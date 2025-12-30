import { SuiClient } from "@mysten/sui/client";
import { Transaction } from "@mysten/sui/transactions";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { getFaucetHost, requestSuiFromFaucetV2 } from "@mysten/sui/faucet";

const LOCALNET_URL = "http://127.0.0.1:9000";

// These will be filled in after deployment
let PACKAGE_ID =
	"0x97ea80774786441f729e19c107423bc99466a01ba93876a3d4702ecac07bd28f";
let POST_OFFICE_ID =
	"0x5aaedfd4bb1ec2938d533196bed98df49fec5c25c9b182d18827ca811c55cec9";
let SENDER_MAILBOX_ID = "";
let RECIPIENT_MAILBOX_ID = "";

// ============================================
// Setup Client and Keypairs
// ============================================
const client = new SuiClient({ url: LOCALNET_URL });

// Generate new keypairs for testing (or use existing ones)
const senderKeypair = Ed25519Keypair.generate();
const recipientKeypair = Ed25519Keypair.generate();

const senderAddress = senderKeypair.getPublicKey().toSuiAddress();
const recipientAddress = recipientKeypair.getPublicKey().toSuiAddress();

console.log("Sender Address:", senderAddress);
console.log("Recipient Address:", recipientAddress);

/**
 * Get SUI balance
 */
async function getBalance(address: string): Promise<string> {
	const balance = await client.getBalance({
		owner: address,
		coinType: "0x2::sui::SUI",
	});
	const suiAmount = (Number(balance.totalBalance) / 1_000_000_000).toFixed(4);
	console.log(`Balance for ${address}: ${suiAmount} SUI`);
	return balance.totalBalance;
}

// ============================================
// Helper Functions
// ============================================

/**
 * Register a mailbox for a user
 */
async function registerMailbox(keypair: Ed25519Keypair): Promise<string> {
	console.log("\n=== Registering Mailbox ===");
	const userAddress = keypair.getPublicKey().toSuiAddress();
	console.log("User:", userAddress);

	const tx = new Transaction();

	tx.moveCall({
		target: `${PACKAGE_ID}::receiving::register_address`,
		arguments: [tx.object(POST_OFFICE_ID)],
	});

	const result = await client.signAndExecuteTransaction({
		signer: keypair,
		transaction: tx,
		options: {
			showEffects: true,
			showObjectChanges: true,
			showEvents: true,
		},
	});

	console.log("Transaction Digest:", result.digest);
	console.log("Status:", result.effects?.status.status);

	// Find the created Mailbox
	const createdMailbox = result.objectChanges?.find(
		(change) =>
			change.type === "created" &&
			change.objectType.includes("::receiving::Mailbox")
	);

	if (createdMailbox && createdMailbox.type === "created") {
		console.log("✅ Mailbox created:", createdMailbox.objectId);
		return createdMailbox.objectId;
	}

	throw new Error("Failed to create mailbox");
}

/**
 * Create and send a Letter to recipient's mailbox
 */
async function sendLetterToRecipient(
	senderKeypair: Ed25519Keypair,
	message: string,
	recipientAddress: string
): Promise<string> {
	console.log("\n=== Creating and Sending Letter ===");
	console.log("Message:", message);
	console.log("Recipient:", recipientAddress);

	const tx = new Transaction();

	// Convert message to bytes
	const messageBytes = Array.from(new TextEncoder().encode(message));

	const [letter] = tx.moveCall({
		target: `${PACKAGE_ID}::receiving::create_letter`,
		arguments: [tx.pure.vector("u8", messageBytes)],
	});

	tx.moveCall({
		target: `${PACKAGE_ID}::receiving::send`,
		typeArguments: [`${PACKAGE_ID}::receiving::Letter`],
		arguments: [
			tx.object(POST_OFFICE_ID),
			letter,
			tx.pure.address(recipientAddress),
		],
	});

	try {
		const result = await client.signAndExecuteTransaction({
			signer: senderKeypair,
			transaction: tx,
			options: {
				showEffects: true,
				showObjectChanges: true,
			},
		});

		console.log("Transaction Digest:", result.digest);
		console.log("Status:", result.effects?.status.status);

		// Wait for transaction to be indexed
		await client.waitForTransaction({
			digest: result.digest,
		});

		if (result.effects?.status.status === "success") {
			console.log("✅ Letter created and sent successfully");

			// Find the created letter ID and its owner
			const createdLetters = result.objectChanges?.filter(
				(change) =>
					change.type === "created" &&
					change.objectType === `${PACKAGE_ID}::receiving::Letter`
			);

			if (createdLetters && createdLetters.length > 0) {
				const letterChange: any = createdLetters[0];
				console.log("Letter ID:", letterChange.objectId);
				console.log("Letter owner:", letterChange.owner);
				return letterChange.objectId;
			}

			// Also check transferred objects
			const transferredLetters = result.objectChanges?.filter(
				(change) =>
					change.type === "transferred" &&
					change.objectType?.includes("::receiving::Letter")
			);

			if (transferredLetters && transferredLetters.length > 0) {
				console.log(
					"Letter transferred to:",
					(transferredLetters[0] as any).recipient
				);
			}
		}

		throw new Error(
			`Transaction failed: ${
				result.effects?.status.error || "Unknown error"
			}`
		);
	} catch (error: any) {
		console.error("Transaction failed with error:", error);
		throw error;
	}
}

/**
 * Receive a letter from mailbox
 */
async function receiveLetter(
	recipientKeypair: Ed25519Keypair,
	mailboxId: string,
	receivingObjectId: string
): Promise<void> {
	console.log("\n=== Receiving Letter from Mailbox ===");
	console.log("Mailbox ID:", mailboxId);
	console.log("Receiving Object ID:", receivingObjectId);

	const recipientAddress = recipientKeypair.getPublicKey().toSuiAddress();

	const tx = new Transaction();

	const [receivedLetter] = tx.moveCall({
		target: `${PACKAGE_ID}::receiving::receive`,
		typeArguments: [`${PACKAGE_ID}::receiving::Letter`],
		arguments: [
			tx.object(mailboxId), // &mut Mailbox
			tx.object(receivingObjectId),
		],
	});

	// Must handle the returned letter (cannot be dropped)
	// Transfer it to the recipient
	tx.transferObjects([receivedLetter], recipientAddress);

	const result = await client.signAndExecuteTransaction({
		signer: recipientKeypair,
		transaction: tx,
		options: {
			showEffects: true,
			showObjectChanges: true,
			showEvents: true,
		},
	});

	console.log("Transaction Digest:", result.digest);
	console.log("Status:", result.effects?.status.status);

	if (result.effects?.status.status === "success") {
		console.log("✅ Letter received successfully");

		// Get owner of the received letter
		const transferredLetter = result.objectChanges?.find(
			(change) =>
				change.type === "transferred" &&
				change.objectType?.includes("::receiving::Letter")
		);

		if (transferredLetter && transferredLetter.type === "transferred") {
			console.log(
				"Letter owner after receive:",
				transferredLetter.recipient
			);
			console.log("Letter ID:", transferredLetter.objectId);
		}
	} else {
		console.log("❌ Failed to receive letter:", result.effects?.status);
	}
}

async function receiveLetterWithReceivingRef(
	recipientKeypair: Ed25519Keypair,
	mailboxId: string,
	receivingObjectId: string
): Promise<void> {
	const recipientAddress = recipientKeypair.getPublicKey().toSuiAddress();

	// Get the object data to get its version and digest
	const objectData = await client.getObject({
		id: receivingObjectId,
		options: { showOwner: true },
	});

	console.log("Object version", objectData.data?.version);
	console.log("Object digest", objectData.data?.digest);

	if (!objectData.data) {
		throw new Error(`Object ${receivingObjectId} not found`);
	}

	const tx = new Transaction();

	// Call: receive<T>(mailbox: &mut Mailbox, to_receive: Receiving<T>, ctx: &mut TxContext): T
	const [receivedLetter] = tx.moveCall({
		target: `${PACKAGE_ID}::receiving::receive`,
		typeArguments: [`${PACKAGE_ID}::receiving::Letter`],
		arguments: [
			tx.object(mailboxId), // &mut Mailbox
			tx.receivingRef({
				objectId: receivingObjectId,
				version: objectData.data.version,
				digest: objectData.data.digest,
			}), // Receiving<T>
		],
	});

	// Must handle the returned letter (cannot be dropped)
	// Transfer it to the recipient
	tx.transferObjects([receivedLetter], recipientAddress);

	const result = await client.signAndExecuteTransaction({
		signer: recipientKeypair,
		transaction: tx,
		options: {
			showEffects: true,
			showObjectChanges: true,
			showEvents: true,
		},
	});

	console.log("Transaction Digest:", result.digest);
	console.log("Status:", result.effects?.status.status);

	if (result.effects?.status.status === "success") {
		console.log("✅ Letter received successfully");
	} else {
		console.log("❌ Failed to receive letter:", result.effects?.status);
	}
}

/**
 * Get all objects owned by an address
 */
async function getOwnedObjects(address: string): Promise<any[]> {
	console.log("\n=== Objects owned by", address, "===");

	const objects = await client.getOwnedObjects({
		owner: address,
		options: {
			showType: true,
			showContent: true,
		},
	});

	console.log("Total objects:", objects.data.length);

	const objectList: any[] = [];
	objects.data.forEach((obj, index) => {
		if (obj.data) {
			console.log(`\n[${index + 1}] Object ID:`, obj.data.objectId);
			console.log("    Type:", obj.data.type);
			objectList.push(obj.data);
		}
	});

	return objectList;
}

/**
 * Test 1: Register mailboxes for sender and recipient
 */
async function test1_RegisterMailboxes() {
	console.log("\n╔═══════════════════════════════════════╗");
	console.log("║  TEST 1: Register Mailboxes           ║");
	console.log("╚═══════════════════════════════════════╝");

	try {
		console.log("\nRegistering sender mailbox...");
		SENDER_MAILBOX_ID = await registerMailbox(senderKeypair);

		console.log("\nRegistering recipient mailbox...");
		RECIPIENT_MAILBOX_ID = await registerMailbox(recipientKeypair);

		console.log("\n✅ TEST 1 PASSED");
		console.log("SENDER_MAILBOX_ID:", SENDER_MAILBOX_ID);
		console.log("RECIPIENT_MAILBOX_ID:", RECIPIENT_MAILBOX_ID);
	} catch (error) {
		console.error("\n❌ TEST 1 FAILED:", error);
	}
}

/**
 * Test 2: Send a letter from sender to recipient
 */
async function test2_SendLetter() {
	console.log("\n╔═══════════════════════════════════════╗");
	console.log("║  TEST 2: Send Letter to Recipient     ║");
	console.log("╚═══════════════════════════════════════╝");

	try {
		// Send a letter to recipient
		await sendLetterToRecipient(
			senderKeypair,
			"Hello from test 2!",
			recipientAddress
		);

		// Wait a bit for indexing
		await new Promise((resolve) => setTimeout(resolve, 1000));

		console.log("\n✅ TEST 2 PASSED");
	} catch (error) {
		console.error("\n❌ TEST 2 FAILED:", error);
	}
}

/**
 * Test 3: Receive letter at recipient's mailbox
 */
async function test3_ReceiveLetter() {
	console.log("\n╔═══════════════════════════════════════╗");
	console.log("║  TEST 3: Receive Letter from Mailbox  ║");
	console.log("╚═══════════════════════════════════════╝");

	try {
		// Get objects owned by the mailbox address (letters sent to it)
		const mailboxObjects = await getOwnedObjects(RECIPIENT_MAILBOX_ID);

		// Filter for Letter objects
		const letters = mailboxObjects.filter((obj) =>
			obj.type?.includes("::receiving::Letter")
		);

		if (letters.length === 0) {
			console.log("⚠️  No letters in mailbox to receive");
			return;
		}

		console.log(`\n📬 Found ${letters.length} letter(s) in mailbox`);

		// Receive the first letter
		const letterToReceive = letters[0];
		console.log("\nReceiving letter:", letterToReceive.objectId);

		await receiveLetter(
			recipientKeypair,
			RECIPIENT_MAILBOX_ID,
			letterToReceive.objectId
		);

		console.log("\n✅ TEST 3 PASSED");
	} catch (error) {
		console.error("\n❌ TEST 3 FAILED:", error);
	}
}

/**
 * Test 4: Send multiple letters to same recipient
 */
async function test4_MultipleSends() {
	console.log("\n╔═══════════════════════════════════════╗");
	console.log("║  TEST 4: Send Multiple Letters        ║");
	console.log("╚═══════════════════════════════════════╝");

	try {
		// Send first letter
		await sendLetterToRecipient(
			senderKeypair,
			"First message",
			recipientAddress
		);
		await new Promise((resolve) => setTimeout(resolve, 1000));

		// Send second letter
		await sendLetterToRecipient(
			senderKeypair,
			"Second message",
			recipientAddress
		);
		await new Promise((resolve) => setTimeout(resolve, 1000));

		// Send third letter
		await sendLetterToRecipient(
			senderKeypair,
			"Third message",
			recipientAddress
		);
		await new Promise((resolve) => setTimeout(resolve, 1000));

		// Check mailbox has multiple letters
		const mailboxObjects = await getOwnedObjects(RECIPIENT_MAILBOX_ID);
		const letters = mailboxObjects.filter((obj) =>
			obj.type?.includes("::receiving::Letter")
		);
		console.log(`\n📬 Mailbox has ${letters.length} letter(s) waiting`);

		// Receuve all letters
		console.log("\nReceiving letter:", letters[0].objectId);
		await receiveLetter(
			recipientKeypair,
			RECIPIENT_MAILBOX_ID,
			letters[0].objectId
		);
		await new Promise((resolve) => setTimeout(resolve, 1000));

		console.log("\nReceiving letter:", letters[1].objectId);
		await receiveLetterWithReceivingRef(
			recipientKeypair,
			RECIPIENT_MAILBOX_ID,
			letters[1].objectId
		);
		await new Promise((resolve) => setTimeout(resolve, 1000));

		console.log("\nReceiving letter:", letters[2].objectId);
		await receiveLetter(
			recipientKeypair,
			RECIPIENT_MAILBOX_ID,
			letters[2].objectId
		);
		await new Promise((resolve) => setTimeout(resolve, 1000));

		// Check mailbox is empty
		const finalMailboxObjects = await getOwnedObjects(RECIPIENT_MAILBOX_ID);
		const finalLetters = finalMailboxObjects.filter((obj) =>
			obj.type?.includes("::receiving::Letter")
		);
		console.log(
			`\n📬 Mailbox now has ${finalLetters.length} letter(s) waiting`
		);
	} catch (error) {
		console.error("\n❌ TEST 4 FAILED:", error);
	}
}

/**
 * Test 5: Security test - try to receive from wrong owner (should fail)
 */
async function test5_SecurityTest() {
	console.log("\n╔═══════════════════════════════════════╗");
	console.log("║  TEST 5: Security Test - Wrong Owner  ║");
	console.log("╚═══════════════════════════════════════╝");

	try {
		// Create attacker keypair
		const attackerKeypair = Ed25519Keypair.generate();
		const attackerAddress = attackerKeypair.getPublicKey().toSuiAddress();

		console.log("Attacker Address:", attackerAddress);

		// Fund attacker
		await requestSuiFromFaucetV2({
			host: getFaucetHost("localnet"),
			recipient: attackerAddress,
		});
		await new Promise((resolve) => setTimeout(resolve, 1000));

		// Send a letter to sender's own mailbox
		await sendLetterToRecipient(
			senderKeypair,
			"Secret message",
			senderAddress
		);

		// Get the letters in sender's mailbox
		const mailboxObjects = await getOwnedObjects(SENDER_MAILBOX_ID);
		const letters = mailboxObjects.filter((obj) =>
			obj.type?.includes("::receiving::Letter")
		);
		if (letters.length === 0) {
			console.log("⚠️  No letters in mailbox");
			return;
		}
		const receivingObjectId = letters[0].objectId;

		// Try to receive with attacker's keypair (should fail)
		console.log(
			"\n🔴 Attacker attempting to receive from sender's mailbox..."
		);
		await receiveLetter(
			attackerKeypair,
			SENDER_MAILBOX_ID,
			receivingObjectId
		);

		console.log(
			"\n❌ TEST 5 FAILED: Security breach! Attacker was able to receive"
		);
	} catch (error: any) {
		// This should fail with an assertion error
		if (
			error.toString().includes("MoveAbort") ||
			error.toString().includes("assertion")
		) {
			console.log("\n✅ TEST 5 PASSED: Security working correctly");
			console.log(
				"Expected error (assertion failed):",
				error.message || error
			);
		} else {
			console.log("\n❌ TEST 5 FAILED with unexpected error:", error);
		}
	}
}

// ============================================
// Main Test Runner
// ============================================

async function main() {
	await requestSuiFromFaucetV2({
		host: getFaucetHost("localnet"),
		recipient: senderAddress,
	});
	await requestSuiFromFaucetV2({
		host: getFaucetHost("localnet"),
		recipient: recipientAddress,
	});

	// Wait for faucet transactions to complete
	await new Promise((resolve) => setTimeout(resolve, 2000));

	await getBalance(senderAddress);
	await getBalance(recipientAddress);

	// Run all tests
	await test1_RegisterMailboxes();

	// Add delay before Test 2
	await new Promise((resolve) => setTimeout(resolve, 2000));

	await test2_SendLetter();
	await test3_ReceiveLetter();
	await test4_MultipleSends();
	await test5_SecurityTest();

	console.log("\n╔═══════════════════════════════════════╗");
	console.log("║  All Tests Completed!                 ║");
	console.log("╚═══════════════════════════════════════╝");
}

// Run the tests
main().catch(console.error);

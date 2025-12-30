/*
/// Module: receiving
module receiving::receiving;
*/

// For Move coding conventions, see
// https://docs.sui.io/concepts/sui-move-concepts/conventions

module receiving::receiving;

use sui::derived_object;
use sui::transfer::Receiving;

public struct PostOffice has key {
    id: UID,
}

public struct Mailbox has key {
    id: UID,
    owner: address,
}

// Letter object for testing and demonstration
public struct Letter has key, store {
    id: UID,
    message: vector<u8>,
}

// Function to create a new letter
public fun create_letter(message: vector<u8>, ctx: &mut TxContext): Letter {
    Letter {
        id: object::new(ctx),
        message,
    }
}

// Function to read a letter's message
public fun read_message(letter: &Letter): vector<u8> {
    letter.message
}

fun init(ctx: &mut TxContext) {
    let po = PostOffice {
        id: object::new(ctx),
    };
    transfer::share_object(po)
}

public fun register_address(office: &mut PostOffice, ctx: &mut TxContext) {
    transfer::share_object(Mailbox {
        id: derived_object::claim(&mut office.id, ctx.sender()),
        owner: ctx.sender(),
    })
}

public fun send<T: key + store>(office: &PostOffice, parcel: T, recipient: address) {
    let mailbox = derived_object::derive_address(office.id.to_inner(), recipient);
    transfer::public_transfer(parcel, mailbox);
}

public fun receive<T: key + store>(
    mailbox: &mut Mailbox,
    to_receive: Receiving<T>,
    ctx: &mut TxContext,
): T {
    assert!(mailbox.owner == ctx.sender());

    let parcel = transfer::public_receive(&mut mailbox.id, to_receive);

    parcel
}

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(ctx)
}

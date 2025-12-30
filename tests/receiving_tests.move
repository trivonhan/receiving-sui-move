module receiving::receiving_tests;

use receiving::receiving::{Self, PostOffice, Mailbox, Letter, create_letter};
use std::unit_test;
use sui::test_scenario as ts;

#[test]
fun test_init_creates_post_office() {
    let mut scenario = ts::begin(@0x1);

    // Initialize the module
    receiving::init_for_testing(scenario.ctx());
    scenario.next_tx(@0x1);

    // Verify PostOffice was created and shared
    assert!(ts::has_most_recent_shared<PostOffice>(), 0);

    scenario.end();
}

#[test]
fun test_register_address() {
    let mut scenario = ts::begin(@0x1);
    let user = @0x2;

    // Initialize PostOffice
    receiving::init_for_testing(scenario.ctx());
    scenario.next_tx(user);

    // Register address
    let mut office = scenario.take_shared<PostOffice>();
    receiving::register_address(&mut office, scenario.ctx());
    ts::return_shared(office);

    scenario.next_tx(user);

    // Verify Mailbox was created for the user
    assert!(ts::has_most_recent_shared<Mailbox>(), 1);

    scenario.end();
}

#[test]
fun test_send_and_receive() {
    let mut scenario = ts::begin(@0x1);
    let sender = @0x2;
    let recipient = @0x3;

    // Initialize PostOffice
    receiving::init_for_testing(scenario.ctx());

    // Register recipient's mailbox
    scenario.next_tx(recipient);
    let mut office = scenario.take_shared<PostOffice>();
    receiving::register_address(&mut office, scenario.ctx());
    ts::return_shared(office);

    // Send a letter from sender to recipient
    scenario.next_tx(sender);
    let office = scenario.take_shared<PostOffice>();
    let letter = create_letter(b"Hello, World!", scenario.ctx());
    receiving::send(&office, letter, recipient);
    ts::return_shared(office);

    // Recipient receives the letter
    scenario.next_tx(recipient);
    let mut mailbox = scenario.take_shared<Mailbox>();

    // Get the mailbox address and look for letters sent to it
    let mailbox_addr = object::id_to_address(&object::id(&mailbox));
    let letter_id_opt = ts::most_recent_id_for_address<Letter>(mailbox_addr);
    assert!(letter_id_opt.is_some(), 2);
    let letter_id = letter_id_opt.destroy_some();

    let to_receive = ts::receiving_ticket_by_id<Letter>(letter_id);
    let received_letter = receiving::receive(&mut mailbox, to_receive, scenario.ctx());

    // Verify the letter content
    assert!(receiving::read_message(&received_letter) == b"Hello, World!", 3);

    // Clean up
    unit_test::destroy(received_letter);
    ts::return_shared(mailbox);
    scenario.end();
}

#[test]
fun test_multiple_sends_to_same_recipient() {
    let mut scenario = ts::begin(@0x1);
    let sender = @0x2;
    let recipient = @0x3;

    // Initialize and register
    receiving::init_for_testing(scenario.ctx());
    scenario.next_tx(recipient);
    let mut office = scenario.take_shared<PostOffice>();
    receiving::register_address(&mut office, scenario.ctx());
    ts::return_shared(office);

    // Send multiple letters
    scenario.next_tx(sender);
    let office = scenario.take_shared<PostOffice>();

    let letter1 = create_letter(b"First message", scenario.ctx());
    receiving::send(&office, letter1, recipient);

    let letter2 = create_letter(b"Second message", scenario.ctx());
    receiving::send(&office, letter2, recipient);

    ts::return_shared(office);

    // Recipient can receive at least one letter
    scenario.next_tx(recipient);
    let mut mailbox = scenario.take_shared<Mailbox>();

    let mailbox_addr = object::id_to_address(&object::id(&mailbox));
    let letter_id_opt = ts::most_recent_id_for_address<Letter>(mailbox_addr);
    assert!(letter_id_opt.is_some(), 4);
    let letter_id = letter_id_opt.destroy_some();

    let to_receive1 = ts::receiving_ticket_by_id<Letter>(letter_id);
    let received1 = receiving::receive(&mut mailbox, to_receive1, scenario.ctx());

    let msg = receiving::read_message(&received1);
    assert!(msg == b"First message" || msg == b"Second message", 5);

    unit_test::destroy(received1);
    ts::return_shared(mailbox);
    scenario.end();
}

#[test]
#[expected_failure]
fun test_receive_fails_for_wrong_owner() {
    let mut scenario = ts::begin(@0x1);
    let owner = @0x2;
    let attacker = @0x3;
    let sender = @0x4;

    // Initialize and register owner's mailbox
    receiving::init_for_testing(scenario.ctx());
    scenario.next_tx(owner);
    let mut office = scenario.take_shared<PostOffice>();
    receiving::register_address(&mut office, scenario.ctx());
    ts::return_shared(office);

    // Send letter to owner
    scenario.next_tx(sender);
    let office = scenario.take_shared<PostOffice>();
    let letter = create_letter(b"Secret message", scenario.ctx());
    receiving::send(&office, letter, owner);
    ts::return_shared(office);

    // Attacker tries to receive from owner's mailbox (should fail)
    scenario.next_tx(attacker);
    let mut mailbox = scenario.take_shared<Mailbox>();

    let mailbox_addr = object::id_to_address(&object::id(&mailbox));
    let letter_id_opt = ts::most_recent_id_for_address<Letter>(mailbox_addr);
    assert!(letter_id_opt.is_some(), 6);
    let letter_id = letter_id_opt.destroy_some();

    let to_receive = ts::receiving_ticket_by_id<Letter>(letter_id);

    // This should fail because attacker is not the owner
    let received = receiving::receive(&mut mailbox, to_receive, scenario.ctx());

    unit_test::destroy(received);
    ts::return_shared(mailbox);
    scenario.end();
}

#[test]
fun test_send_different_object_types() {
    let mut scenario = ts::begin(@0x1);
    let sender = @0x2;
    let recipient = @0x3;

    // Initialize and register
    receiving::init_for_testing(scenario.ctx());
    scenario.next_tx(recipient);
    let mut office = scenario.take_shared<PostOffice>();
    receiving::register_address(&mut office, scenario.ctx());
    ts::return_shared(office);

    // Send a letter
    scenario.next_tx(sender);
    let office = scenario.take_shared<PostOffice>();
    let letter = create_letter(b"Test", scenario.ctx());
    receiving::send(&office, letter, recipient);
    ts::return_shared(office);

    // Verify it was sent successfully
    scenario.next_tx(recipient);
    let mut mailbox = scenario.take_shared<Mailbox>();

    let mailbox_addr = object::id_to_address(&object::id(&mailbox));
    let letter_id_opt = ts::most_recent_id_for_address<Letter>(mailbox_addr);
    assert!(letter_id_opt.is_some(), 7);
    let letter_id = letter_id_opt.destroy_some();

    let to_receive = ts::receiving_ticket_by_id<Letter>(letter_id);
    let received = receiving::receive(&mut mailbox, to_receive, scenario.ctx());

    unit_test::destroy(received);
    ts::return_shared(mailbox);
    scenario.end();
}

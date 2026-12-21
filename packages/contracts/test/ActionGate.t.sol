// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ActionGate} from "../src/ActionGate.sol";
import {Base} from "./Base.sol";

contract ActionGateTest is Base {
    bytes32 internal id;
    uint64 internal deadline;

    function setUp() public {
        _deploy();
        id = _gate();
        deadline = _action(id, 2);
    }

    function _expectSignals(uint64 epoch, uint256 root, uint256 nullifier, bytes32 ticket) internal {
        uint256 message = actionGate.messageFor(id, ACTION, epoch, root, ticket, deadline);
        verifier.accept(
            [
                root,
                nullifier,
                uint256(keccak256(abi.encodePacked(message))) >> 8,
                uint256(keccak256(abi.encodePacked(actionGate.scopeFor(id, ACTION)))) >> 8
            ]
        );
    }

    function testRedeemRecordsTicketOnce() public {
        _expectSignals(1, 111, 7, "ticket");
        actionGate.redeem(id, ACTION, 1, 7, "ticket", _points());
        require(actionGate.ticketOf(id, ACTION, 7) == bytes32("ticket"), "ticket");
        require(actionGate.getAction(id, ACTION).redeemed == 1, "count");
        vm.expectRevert(ActionGate.AlreadyRedeemed.selector);
        actionGate.redeem(id, ACTION, 1, 7, "ticket", _points());
    }

    function testSpentStaysSpentAfterRootRotation() public {
        _expectSignals(1, 111, 7, "ticket");
        actionGate.redeem(id, ACTION, 1, 7, "ticket", _points());
        uint256 scopeBefore = actionGate.scopeFor(id, ACTION);
        vm.prank(issuer);
        registry.advanceRoot(id, 111, 1, 222, SNAP, "");
        require(actionGate.scopeFor(id, ACTION) == scopeBefore, "scope must not move");
        _expectSignals(2, 222, 7, "ticket-2");
        vm.expectRevert(ActionGate.AlreadyRedeemed.selector);
        actionGate.redeem(id, ACTION, 2, 7, "ticket-2", _points());
    }

    function testOldEpochAndOldRootProofsRejected() public {
        _expectSignals(1, 111, 7, "ticket");
        vm.prank(issuer);
        registry.advanceRoot(id, 111, 1, 222, SNAP, "");
        vm.expectRevert(ActionGate.StaleEpoch.selector);
        actionGate.redeem(id, ACTION, 1, 7, "ticket", _points());
        // Relabelling the old proof with the new epoch changes the signals.
        vm.expectRevert(ActionGate.BadProof.selector);
        actionGate.redeem(id, ACTION, 2, 7, "ticket", _points());
    }

    function testAlteredTicketRejected() public {
        _expectSignals(1, 111, 7, "ticket");
        vm.expectRevert(ActionGate.BadProof.selector);
        actionGate.redeem(id, ACTION, 1, 7, "tickeT", _points());
        require(!actionGate.usedNullifier(id, ACTION, 7), "not spent on failure");
    }

    function testFuzzAlteredNullifierRejected(uint256 nullifier) public {
        _expectSignals(1, 111, 7, "ticket");
        if (nullifier == 7) return;
        vm.expectRevert(ActionGate.BadProof.selector);
        actionGate.redeem(id, ACTION, 1, nullifier, "ticket", _points());
    }

    function testCapacityPauseDeadlineAndUnknownAction() public {
        verifier.setAcceptAll(true);
        vm.expectRevert(ActionGate.UnknownAction.selector);
        actionGate.redeem(id, keccak256("none"), 1, 1, "t", _points());

        vm.prank(issuer);
        registry.setPaused(id, true, "");
        vm.expectRevert(ActionGate.GateIsPaused.selector);
        actionGate.redeem(id, ACTION, 1, 1, "t", _points());
        vm.prank(issuer);
        registry.setPaused(id, false, "");

        actionGate.redeem(id, ACTION, 1, 1, "t1", _points());
        actionGate.redeem(id, ACTION, 1, 2, "t2", _points());
        vm.expectRevert(ActionGate.CapacityReached.selector);
        actionGate.redeem(id, ACTION, 1, 3, "t3", _points());

        vm.warp(deadline + 1);
        vm.expectRevert(ActionGate.ActionClosed.selector);
        actionGate.redeem(id, ACTION, 1, 4, "t4", _points());
    }

    function testZeroTicketRejected() public {
        verifier.setAcceptAll(true);
        vm.expectRevert(ActionGate.InvalidTicket.selector);
        actionGate.redeem(id, ACTION, 1, 1, bytes32(0), _points());
    }

    function testActionIsImmutableAndIssuerOnly() public {
        vm.prank(issuer);
        vm.expectRevert(ActionGate.ActionExists.selector);
        actionGate.registerAction(id, ACTION, deadline, 100, "");
        vm.expectRevert(ActionGate.NotIssuer.selector);
        actionGate.registerAction(id, keccak256("other"), deadline, 100, "");
        vm.prank(issuer);
        vm.expectRevert(ActionGate.InvalidAction.selector);
        actionGate.registerAction(id, keccak256("past"), uint64(block.timestamp), 100, "");
    }

    function testRelayerRegistersWithIssuerSignature() public {
        bytes32 action = keccak256("signed");
        bytes32 structHash = keccak256(abi.encode(actionGate.REGISTER_TYPEHASH(), id, action, deadline, uint32(5)));
        bytes memory sig = _sign(ISSUER_KEY, address(actionGate), "SaesameActionGate", structHash);
        actionGate.registerAction(id, action, deadline, 5, sig);
        require(actionGate.getAction(id, action).capacity == 5, "registered");
    }
}

/// @dev Random redemptions and rotations.
contract Handler is Base {
    ActionGate internal target;
    bytes32 internal gateId;
    uint256 public successes;
    uint64 public highestEpoch = 1;
    bool public epochWentBackwards;
    mapping(uint256 => uint256) public times;
    bool public doubleSpend;

    constructor() {
        _deploy();
        verifier.setAcceptAll(true);
        gateId = _gate();
        _action(gateId, 8);
        target = actionGate;
    }

    function redeem(uint256 nullifier) external {
        nullifier %= 16;
        try target.redeem(gateId, ACTION, registry.getGate(gateId).epoch, nullifier, "t", _points()) {
            successes += 1;
            times[nullifier] += 1;
            if (times[nullifier] > 1) doubleSpend = true;
        } catch {}
    }

    function rotate(uint256 next) external {
        uint64 epoch = registry.getGate(gateId).epoch;
        uint256 root = registry.getGate(gateId).root;
        vm.prank(issuer);
        try registry.advanceRoot(gateId, root, epoch, next % 1_000_000 + 1, SNAP, "") {} catch {}
        uint64 now_ = registry.getGate(gateId).epoch;
        if (now_ < highestEpoch) epochWentBackwards = true;
        highestEpoch = now_;
    }

    function redeemed() external view returns (uint32) {
        return target.getAction(gateId, ACTION).redeemed;
    }
}

contract ActionGateInvariantTest {
    Handler internal handler;

    function setUp() public {
        handler = new Handler();
    }

    function targetContracts() external view returns (address[] memory targets) {
        targets = new address[](1);
        targets[0] = address(handler);
    }

    function invariant_noDoubleSpendAcrossRotations() public view {
        require(!handler.doubleSpend(), "double spend");
    }

    function invariant_countMatchesAndRespectsCapacity() public view {
        require(handler.redeemed() == handler.successes(), "count");
        require(handler.redeemed() <= 8, "capacity");
    }

    function invariant_epochMonotonic() public view {
        require(!handler.epochWentBackwards(), "epoch");
    }
}

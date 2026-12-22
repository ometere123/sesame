// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISaesameRegistry} from "../src/ISaesameRegistry.sol";
import {SaesameGated} from "../src/SaesameGated.sol";
import {ReadersChoice} from "../src/examples/ReadersChoice.sol";
import {Base} from "./Base.sol";

contract ReadersChoiceTest is Base {
    ReadersChoice internal ballot;
    bytes32 internal id;

    function setUp() public {
        _deploy();
        id = _gate();
        ballot = new ReadersChoice(ISaesameRegistry(address(registry)), verifier, issuer, uint64(block.timestamp + 1 days));
    }

    function _proof(uint64 epoch, uint256 nullifier) internal view returns (SaesameGated.MemberProof memory) {
        return SaesameGated.MemberProof({gateId: id, epoch: epoch, nullifier: nullifier, points: _points()});
    }

    function _expect(uint64 epoch, uint256 root, uint256 nullifier, uint8 choice) internal {
        uint256 message =
            ballot.saesameMessage(id, ballot.BALLOT(), epoch, root, bytes32(uint256(choice)));
        verifier.accept(
            [
                root,
                nullifier,
                uint256(keccak256(abi.encodePacked(message))) >> 8,
                uint256(keccak256(abi.encodePacked(ballot.saesameScope(id, ballot.BALLOT())))) >> 8
            ]
        );
    }

    function testVoteCountsOnce() public {
        _expect(1, 111, 7, 2);
        ballot.vote(_proof(1, 7), 2);
        require(ballot.tally()[2] == 1, "count");
        require(ballot.saesameUsed(id, ballot.BALLOT(), 7), "used");
        vm.expectRevert(SaesameGated.AlreadyUsed.selector);
        ballot.vote(_proof(1, 7), 2);
    }

    function testSubmitterCannotChangeTheChoice() public {
        _expect(1, 111, 7, 2);
        vm.expectRevert(SaesameGated.BadProof.selector);
        ballot.vote(_proof(1, 7), 1);
    }

    function testMembershipChangeRejectsOldProofsAndDoesNotAllowASecondVote() public {
        _expect(1, 111, 7, 0);
        ballot.vote(_proof(1, 7), 0);
        vm.prank(issuer);
        registry.advanceRoot(id, 111, 1, 222, SNAP, "");
        vm.expectRevert(SaesameGated.StaleEpoch.selector);
        ballot.vote(_proof(1, 8), 0);
        _expect(2, 222, 7, 0);
        vm.expectRevert(SaesameGated.AlreadyUsed.selector);
        ballot.vote(_proof(2, 7), 0);
    }

    function testAnotherIssuersGateIsNotAccepted() public {
        address other = vm.addr(OTHER_KEY);
        vm.prank(other);
        bytes32 theirs = registry.createGate(other, SALT, 111, SNAP, POLICY, "");
        verifier.setAcceptAll(true);
        SaesameGated.MemberProof memory proof = _proof(1, 9);
        proof.gateId = theirs;
        vm.expectRevert(SaesameGated.GateNotAccepted.selector);
        ballot.vote(proof, 0);
    }

    function testPausedClosedAndInvalid() public {
        verifier.setAcceptAll(true);
        vm.expectRevert(ReadersChoice.InvalidChoice.selector);
        ballot.vote(_proof(1, 1), 3);
        vm.prank(issuer);
        registry.setPaused(id, true, "");
        vm.expectRevert(SaesameGated.GateIsPaused.selector);
        ballot.vote(_proof(1, 1), 0);
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(ReadersChoice.BallotClosed.selector);
        ballot.vote(_proof(1, 1), 0);
    }
}

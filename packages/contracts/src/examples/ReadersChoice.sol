// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISemaphoreVerifier} from "@semaphore-protocol/contracts/interfaces/ISemaphoreVerifier.sol";

import {ISaesameRegistry} from "../ISaesameRegistry.sol";
import {SaesameGated} from "../SaesameGated.sol";

/// @title ReadersChoice
/// @notice An example of SaesameGated: the Field Library's vote on its next evening. One vote per
///         card, counted on chain. The choice is public; which member made it is not, beyond being
///         one of the gate's members. Holds and moves no value.
/// @dev It takes the word of one issuer. That issuer decides who is a member, so it can also list
///      extra members of its own; the vote is only as honest as the list. In the public
///      demonstration anyone can get a card, so this count is not a poll of anything.
contract ReadersChoice is SaesameGated {
    uint8 public constant CHOICES = 3;
    bytes32 public constant BALLOT = keccak256("field-library.next-evening.v1");

    address public immutable libraryIssuer;
    uint64 public immutable closesAt;
    uint32[3] private _tally;

    error InvalidChoice();
    error BallotClosed();

    constructor(ISaesameRegistry registry_, ISemaphoreVerifier verifier_, address libraryIssuer_, uint64 closesAt_)
        SaesameGated(registry_, verifier_)
    {
        libraryIssuer = libraryIssuer_;
        closesAt = closesAt_;
    }

    /// @notice Anyone may send this. A copied proof can only cast the same vote.
    function vote(MemberProof calldata proof, uint8 choice) external {
        if (block.timestamp > closesAt) revert BallotClosed();
        if (choice >= CHOICES) revert InvalidChoice();
        _useMembership(proof, BALLOT, bytes32(uint256(choice)));
        _tally[choice] += 1;
    }

    function tally() external view returns (uint32[3] memory) {
        return _tally;
    }

    function _acceptsGate(bytes32, ISaesameRegistry.Gate memory gate) internal view override returns (bool) {
        return gate.issuer == libraryIssuer;
    }
}

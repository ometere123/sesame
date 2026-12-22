// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

import {ISemaphoreVerifier} from "@semaphore-protocol/contracts/interfaces/ISemaphoreVerifier.sol";

import {ISaesameRegistry} from "./ISaesameRegistry.sol";

/// @title SaesameGated
/// @notice Inherit this to let members of a Saesame gate act on your contract, once each per action,
///         without learning which member acted. Everything is checked here, against the current
///         membership root in GateRegistry and the Semaphore verifier. No server has a say.
/// @dev The proof is bound to this chain, this contract, the gate and a `context` naming the action
///      (the scope, so the nullifier repeats for the same member and action), and to the current
///      epoch, root and a `payload` (the message). Put everything a submitter must not be able to
///      change in the payload, such as a choice or a recipient: whoever sends the transaction can
///      only do exactly what the member proved. The scope never includes the epoch, so a change of
///      membership does not let a member act twice. You must decide which gates you accept.
///      Testnet pilot. Not audited.
abstract contract SaesameGated {
    struct MemberProof {
        bytes32 gateId;
        uint64 epoch;
        uint256 nullifier;
        uint256[8] points;
    }

    /// @dev Matches the depth every Saesame client proves at.
    uint256 private constant TREE_DEPTH = 10;
    bytes32 private constant PROTOCOL = keccak256("SAESAME_V1");
    bytes32 private constant PURPOSE_SCOPE = keccak256("CONTRACT_SCOPE");
    bytes32 private constant PURPOSE_MESSAGE = keccak256("CONTRACT_MESSAGE");

    ISaesameRegistry public immutable saesameRegistry;
    ISemaphoreVerifier public immutable saesameVerifier;

    mapping(bytes32 gateId => mapping(bytes32 context => mapping(uint256 nullifier => bool))) private _used;

    event MemberActed(
        bytes32 indexed gateId, bytes32 indexed context, uint256 indexed nullifier, bytes32 payload, uint64 epoch
    );

    error GateNotAccepted();
    error GateIsPaused();
    error StaleEpoch();
    error AlreadyUsed();
    error BadProof();

    constructor(ISaesameRegistry registry_, ISemaphoreVerifier verifier_) {
        saesameRegistry = registry_;
        saesameVerifier = verifier_;
    }

    /// @dev Say whose word you take: compare `gate.issuer` with an address you trust, or `gateId`
    ///      with the exact gates you serve. Anyone can create a gate, so returning true accepts anyone.
    function _acceptsGate(bytes32 gateId, ISaesameRegistry.Gate memory gate) internal view virtual returns (bool);

    function saesameScope(bytes32 gateId, bytes32 context) public view returns (uint256) {
        return uint256(keccak256(abi.encode(PROTOCOL, PURPOSE_SCOPE, block.chainid, address(this), gateId, context)));
    }

    function saesameMessage(bytes32 gateId, bytes32 context, uint64 epoch, uint256 root, bytes32 payload)
        public
        view
        returns (uint256)
    {
        return uint256(
            keccak256(
                abi.encode(PROTOCOL, PURPOSE_MESSAGE, block.chainid, address(this), gateId, context, epoch, root, payload)
            )
        );
    }

    /// @notice Whether this member has already acted in this context.
    function saesameUsed(bytes32 gateId, bytes32 context, uint256 nullifier) public view returns (bool) {
        return _used[gateId][context][nullifier];
    }

    /// @dev Checks a current member's proof, spends it for this context and reverts otherwise.
    ///      Call it before the effect it guards.
    function _useMembership(MemberProof calldata proof, bytes32 context, bytes32 payload) internal {
        ISaesameRegistry.Gate memory gate = saesameRegistry.getGate(proof.gateId);
        if (!_acceptsGate(proof.gateId, gate)) revert GateNotAccepted();
        if (gate.paused) revert GateIsPaused();
        if (proof.epoch != gate.epoch) revert StaleEpoch();
        if (_used[proof.gateId][context][proof.nullifier]) revert AlreadyUsed();

        // Scope and message are recomputed here; nothing the caller says about them is trusted.
        uint256[4] memory signals = [
            gate.root,
            proof.nullifier,
            _fieldHash(saesameMessage(proof.gateId, context, proof.epoch, gate.root, payload)),
            _fieldHash(saesameScope(proof.gateId, context))
        ];
        uint256[8] calldata p = proof.points;
        if (!saesameVerifier.verifyProof([p[0], p[1]], [[p[2], p[3]], [p[4], p[5]]], [p[6], p[7]], signals, TREE_DEPTH))
        {
            revert BadProof();
        }

        _used[proof.gateId][context][proof.nullifier] = true;
        emit MemberActed(proof.gateId, context, proof.nullifier, payload, proof.epoch);
    }

    /// @dev Matches Semaphore's mapping of arbitrary values into the circuit's field.
    function _fieldHash(uint256 value) private pure returns (uint256) {
        return uint256(keccak256(abi.encodePacked(value))) >> 8;
    }
}

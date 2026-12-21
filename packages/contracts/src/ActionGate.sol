// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISemaphoreVerifier} from "@semaphore-protocol/contracts/interfaces/ISemaphoreVerifier.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {GateRegistry} from "./GateRegistry.sol";

/// @title Saesame ActionGate
/// @notice Records one non-financial ticket per credential per action. Holds and moves no value.
/// @dev The nullifier scope is fixed for an action: it never includes epoch, root, deadline or
///      relayer, so a credential that redeemed once cannot redeem again after a root rotation.
///      The proof message binds the current root, epoch and ticket commitment, so a proof made
///      under an old root or for another ticket is rejected. Anyone may submit a proof; a copied
///      proof can only create the same ticket. Testnet pilot. Not audited.
contract ActionGate is EIP712, ReentrancyGuard {
    struct Action {
        uint64 deadline;
        uint32 capacity;
        uint32 redeemed;
    }

    /// @dev Every proof uses one circuit depth, so proofs do not reveal group size by depth.
    uint256 public constant TREE_DEPTH = 10;
    bytes32 public constant PROTOCOL = keccak256("SAESAME_V1");
    bytes32 public constant PURPOSE_REDEEM_SCOPE = keccak256("REDEEM_SCOPE");
    bytes32 public constant PURPOSE_REDEEM_MESSAGE = keccak256("REDEEM_MESSAGE");
    bytes32 public constant REGISTER_TYPEHASH =
        keccak256("RegisterAction(bytes32 gateId,bytes32 actionId,uint64 deadline,uint32 capacity)");

    GateRegistry public immutable registry;
    ISemaphoreVerifier public immutable verifier;

    mapping(bytes32 gateId => mapping(bytes32 actionId => Action)) private _actions;
    mapping(bytes32 gateId => mapping(bytes32 actionId => mapping(uint256 nullifier => bytes32))) private _tickets;

    event ActionRegistered(bytes32 indexed gateId, bytes32 indexed actionId, uint64 deadline, uint32 capacity);
    event Redeemed(
        bytes32 indexed gateId,
        bytes32 indexed actionId,
        uint256 indexed nullifier,
        bytes32 ticketCommitment,
        uint64 epoch
    );

    error NotIssuer();
    error ActionExists();
    error UnknownAction();
    error InvalidAction();
    error ActionClosed();
    error GateIsPaused();
    error StaleEpoch();
    error CapacityReached();
    error AlreadyRedeemed();
    error InvalidTicket();
    error BadProof();

    constructor(GateRegistry registry_, ISemaphoreVerifier verifier_) EIP712("SaesameActionGate", "1") {
        registry = registry_;
        verifier = verifier_;
    }

    /// @notice Registers an immutable campaign. Only the gate issuer can do this, once per id.
    function registerAction(
        bytes32 gateId,
        bytes32 actionId,
        uint64 deadline,
        uint32 capacity,
        bytes calldata signature
    ) external {
        address issuer = registry.getGate(gateId).issuer;
        if (msg.sender != issuer) {
            bytes32 structHash = keccak256(abi.encode(REGISTER_TYPEHASH, gateId, actionId, deadline, capacity));
            (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(_hashTypedDataV4(structHash), signature);
            if (err != ECDSA.RecoverError.NoError || signer != issuer) revert NotIssuer();
        }
        if (_actions[gateId][actionId].deadline != 0) revert ActionExists();
        if (deadline <= block.timestamp || capacity == 0) revert InvalidAction();
        _actions[gateId][actionId] = Action({deadline: deadline, capacity: capacity, redeemed: 0});
        emit ActionRegistered(gateId, actionId, deadline, capacity);
    }

    function redeem(
        bytes32 gateId,
        bytes32 actionId,
        uint64 epoch,
        uint256 nullifier,
        bytes32 ticketCommitment,
        uint256[8] calldata points
    ) external nonReentrant {
        Action storage action = _actions[gateId][actionId];
        if (action.deadline == 0) revert UnknownAction();
        if (block.timestamp > action.deadline) revert ActionClosed();
        if (ticketCommitment == bytes32(0)) revert InvalidTicket();

        GateRegistry.Gate memory gate = registry.getGate(gateId);
        if (gate.paused) revert GateIsPaused();
        if (epoch != gate.epoch) revert StaleEpoch();
        if (_tickets[gateId][actionId][nullifier] != bytes32(0)) revert AlreadyRedeemed();
        if (action.redeemed >= action.capacity) revert CapacityReached();

        // Scope and message are recomputed here; nothing the caller says about them is trusted.
        uint256[4] memory signals = [
            gate.root,
            nullifier,
            _fieldHash(messageFor(gateId, actionId, epoch, gate.root, ticketCommitment, action.deadline)),
            _fieldHash(scopeFor(gateId, actionId))
        ];
        if (!_verify(points, signals)) revert BadProof();

        _tickets[gateId][actionId][nullifier] = ticketCommitment;
        action.redeemed += 1;
        emit Redeemed(gateId, actionId, nullifier, ticketCommitment, epoch);
    }

    function scopeFor(bytes32 gateId, bytes32 actionId) public view returns (uint256) {
        return uint256(
            keccak256(abi.encode(PROTOCOL, PURPOSE_REDEEM_SCOPE, block.chainid, address(this), gateId, actionId))
        );
    }

    function messageFor(
        bytes32 gateId,
        bytes32 actionId,
        uint64 epoch,
        uint256 root,
        bytes32 ticketCommitment,
        uint64 deadline
    ) public view returns (uint256) {
        return uint256(
            keccak256(
                abi.encode(
                    PROTOCOL,
                    PURPOSE_REDEEM_MESSAGE,
                    block.chainid,
                    address(this),
                    gateId,
                    actionId,
                    epoch,
                    root,
                    ticketCommitment,
                    deadline
                )
            )
        );
    }

    function getAction(bytes32 gateId, bytes32 actionId) external view returns (Action memory) {
        return _actions[gateId][actionId];
    }

    function ticketOf(bytes32 gateId, bytes32 actionId, uint256 nullifier) external view returns (bytes32) {
        return _tickets[gateId][actionId][nullifier];
    }

    function usedNullifier(bytes32 gateId, bytes32 actionId, uint256 nullifier) external view returns (bool) {
        return _tickets[gateId][actionId][nullifier] != bytes32(0);
    }

    function _verify(uint256[8] calldata points, uint256[4] memory signals) private view returns (bool) {
        return verifier.verifyProof(
            [points[0], points[1]],
            [[points[2], points[3]], [points[4], points[5]]],
            [points[6], points[7]],
            signals,
            TREE_DEPTH
        );
    }

    /// @dev Matches Semaphore's mapping of arbitrary values into the circuit's field.
    function _fieldHash(uint256 value) private pure returns (uint256) {
        return uint256(keccak256(abi.encodePacked(value))) >> 8;
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

/// @title Saesame GateRegistry
/// @notice Publishes, per gate, the issuer-approved membership root and the hashes that bind the
///         group snapshot and policy to it. Stores no member data and no wallet list.
/// @dev Every mutation is authorised by the gate issuer, either as msg.sender or with an EIP-712
///      signature so that a relayer can pay gas while the issuer key never holds funds.
///      Testnet pilot. Not audited. No upgrade path and no owner.
contract GateRegistry is EIP712 {
    struct Gate {
        address issuer;
        uint64 epoch;
        bool paused;
        uint256 root;
        bytes32 snapshotHash;
        bytes32 policyHash;
        uint256 nonce;
    }

    /// @dev BN254 scalar field. A membership root outside it can never verify.
    uint256 internal constant SNARK_SCALAR_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    bytes32 public constant CREATE_TYPEHASH =
        keccak256("CreateGate(bytes32 salt,uint256 root,bytes32 snapshotHash,bytes32 policyHash)");
    bytes32 public constant ADVANCE_TYPEHASH = keccak256(
        "AdvanceRoot(bytes32 gateId,uint256 expectedOldRoot,uint64 expectedEpoch,uint256 nextRoot,bytes32 nextSnapshotHash,uint256 nonce)"
    );
    bytes32 public constant POLICY_TYPEHASH = keccak256("SetPolicy(bytes32 gateId,bytes32 policyHash,uint256 nonce)");
    bytes32 public constant PAUSE_TYPEHASH = keccak256("SetPaused(bytes32 gateId,bool paused,uint256 nonce)");

    mapping(bytes32 gateId => Gate) private _gates;
    /// @notice Root history, for auditing revocations.
    mapping(bytes32 gateId => mapping(uint64 epoch => uint256 root)) public rootAt;

    event GateCreated(
        bytes32 indexed gateId, address indexed issuer, uint256 root, bytes32 snapshotHash, bytes32 policyHash
    );
    event RootAdvanced(bytes32 indexed gateId, uint64 indexed epoch, uint256 root, bytes32 snapshotHash);
    event PolicyChanged(bytes32 indexed gateId, bytes32 policyHash);
    event GatePaused(bytes32 indexed gateId, bool paused);

    error NotIssuer();
    error UnknownGate();
    error GateExists();
    error InvalidRoot();
    error InvalidHash();
    error StaleExpectation();

    constructor() EIP712("SaesameGateRegistry", "1") {}

    function gateIdFor(address issuer, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(issuer, salt));
    }

    function createGate(
        address issuer,
        bytes32 salt,
        uint256 root,
        bytes32 snapshotHash,
        bytes32 policyHash,
        bytes calldata signature
    ) external returns (bytes32 gateId) {
        if (issuer == address(0)) revert NotIssuer();
        gateId = gateIdFor(issuer, salt);
        if (_gates[gateId].issuer != address(0)) revert GateExists();
        _checkContent(root, snapshotHash, policyHash);
        _authorize(issuer, keccak256(abi.encode(CREATE_TYPEHASH, salt, root, snapshotHash, policyHash)), signature);

        _gates[gateId] = Gate({
            issuer: issuer,
            epoch: 1,
            paused: false,
            root: root,
            snapshotHash: snapshotHash,
            policyHash: policyHash,
            nonce: 0
        });
        rootAt[gateId][1] = root;
        emit GateCreated(gateId, issuer, root, snapshotHash, policyHash);
    }

    /// @notice Replaces the root. The expected old root and epoch reject concurrent updates.
    function advanceRoot(
        bytes32 gateId,
        uint256 expectedOldRoot,
        uint64 expectedEpoch,
        uint256 nextRoot,
        bytes32 nextSnapshotHash,
        bytes calldata signature
    ) external {
        Gate storage gate = _existing(gateId);
        if (gate.root != expectedOldRoot || gate.epoch != expectedEpoch) revert StaleExpectation();
        if (nextRoot == expectedOldRoot) revert InvalidRoot();
        _checkContent(nextRoot, nextSnapshotHash, gate.policyHash);
        _authorize(
            gate.issuer,
            keccak256(
                abi.encode(
                    ADVANCE_TYPEHASH, gateId, expectedOldRoot, expectedEpoch, nextRoot, nextSnapshotHash, gate.nonce
                )
            ),
            signature
        );

        uint64 epoch = expectedEpoch + 1;
        gate.root = nextRoot;
        gate.snapshotHash = nextSnapshotHash;
        gate.epoch = epoch;
        gate.nonce += 1;
        rootAt[gateId][epoch] = nextRoot;
        emit RootAdvanced(gateId, epoch, nextRoot, nextSnapshotHash);
    }

    function setPolicyHash(bytes32 gateId, bytes32 newHash, bytes calldata signature) external {
        Gate storage gate = _existing(gateId);
        if (newHash == bytes32(0)) revert InvalidHash();
        _authorize(gate.issuer, keccak256(abi.encode(POLICY_TYPEHASH, gateId, newHash, gate.nonce)), signature);
        gate.policyHash = newHash;
        gate.nonce += 1;
        emit PolicyChanged(gateId, newHash);
    }

    function setPaused(bytes32 gateId, bool paused, bytes calldata signature) external {
        Gate storage gate = _existing(gateId);
        _authorize(gate.issuer, keccak256(abi.encode(PAUSE_TYPEHASH, gateId, paused, gate.nonce)), signature);
        gate.paused = paused;
        gate.nonce += 1;
        emit GatePaused(gateId, paused);
    }

    function getGate(bytes32 gateId) external view returns (Gate memory) {
        return _existing(gateId);
    }

    function _existing(bytes32 gateId) private view returns (Gate storage gate) {
        gate = _gates[gateId];
        if (gate.issuer == address(0)) revert UnknownGate();
    }

    function _checkContent(uint256 root, bytes32 snapshotHash, bytes32 policyHash) private pure {
        if (root == 0 || root >= SNARK_SCALAR_FIELD) revert InvalidRoot();
        if (snapshotHash == bytes32(0) || policyHash == bytes32(0)) revert InvalidHash();
    }

    function _authorize(address issuer, bytes32 structHash, bytes calldata signature) private view {
        if (msg.sender == issuer) return;
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(_hashTypedDataV4(structHash), signature);
        if (err != ECDSA.RecoverError.NoError || signer != issuer) revert NotIssuer();
    }
}

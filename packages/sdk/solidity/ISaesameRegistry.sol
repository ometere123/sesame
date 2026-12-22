// SPDX-License-Identifier: MIT
pragma solidity ^0.8.23;

/// @notice What an integrating contract reads from Saesame's GateRegistry.
interface ISaesameRegistry {
    struct Gate {
        address issuer;
        uint64 epoch;
        bool paused;
        uint256 root;
        bytes32 snapshotHash;
        bytes32 policyHash;
        uint256 nonce;
    }

    /// @notice The gate as it stands now. Reverts for a gate that does not exist.
    function getGate(bytes32 gateId) external view returns (Gate memory);
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISemaphoreVerifier} from "@semaphore-protocol/contracts/interfaces/ISemaphoreVerifier.sol";

import {ActionGate} from "../src/ActionGate.sol";
import {GateRegistry} from "../src/GateRegistry.sol";

/// @dev Minimal cheatcode surface; avoids an extra test dependency.
interface Vm {
    function prank(address sender) external;
    function expectRevert(bytes4 selector) external;
    function expectRevert() external;
    function warp(uint256 timestamp) external;
    function chainId(uint256 id) external;
    function sign(uint256 privateKey, bytes32 digest) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function addr(uint256 privateKey) external pure returns (address);
}

/// @dev TEST DOUBLE. Accepts exactly the public signals a test tells it to. It exists to test
///      access control and state rules; real proofs are tested in tests/integration against the
///      real SemaphoreVerifier.
contract TestDoubleVerifier is ISemaphoreVerifier {
    bytes32 public accepted;
    bool public acceptAll;

    function accept(uint256[4] calldata signals) external {
        accepted = keccak256(abi.encode(signals));
    }

    function setAcceptAll(bool value) external {
        acceptAll = value;
    }

    function verifyProof(
        uint256[2] calldata,
        uint256[2][2] calldata,
        uint256[2] calldata,
        uint256[4] calldata signals,
        uint256
    ) external view returns (bool) {
        return acceptAll || keccak256(abi.encode(signals)) == accepted;
    }
}

abstract contract Base {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 internal constant ISSUER_KEY = 0xA11CE;
    uint256 internal constant OTHER_KEY = 0xB0B;
    bytes32 internal constant SALT = keccak256("portal");
    bytes32 internal constant ACTION = keccak256("workshop-ticket");
    bytes32 internal constant SNAP = keccak256("snapshot-1");
    bytes32 internal constant POLICY = keccak256("policy-1");

    GateRegistry internal registry;
    TestDoubleVerifier internal verifier;
    ActionGate internal actionGate;
    address internal issuer;

    function _deploy() internal {
        vm.chainId(97);
        issuer = vm.addr(ISSUER_KEY);
        registry = new GateRegistry();
        verifier = new TestDoubleVerifier();
        actionGate = new ActionGate(registry, verifier);
    }

    function _gate() internal returns (bytes32 id) {
        vm.prank(issuer);
        id = registry.createGate(issuer, SALT, 111, SNAP, POLICY, "");
    }

    function _action(bytes32 id, uint32 capacity) internal returns (uint64 deadline) {
        deadline = uint64(block.timestamp + 1 days);
        vm.prank(issuer);
        actionGate.registerAction(id, ACTION, deadline, capacity, "");
    }

    function _sign(uint256 key, address verifyingContract, string memory name, bytes32 structHash)
        internal
        view
        returns (bytes memory)
    {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256("1"),
                block.chainid,
                verifyingContract
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
        return abi.encodePacked(r, s, v);
    }

    function _points() internal pure returns (uint256[8] memory p) {}
}

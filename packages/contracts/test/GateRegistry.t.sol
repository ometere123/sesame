// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {GateRegistry} from "../src/GateRegistry.sol";
import {Base} from "./Base.sol";

contract GateRegistryTest is Base {
    function setUp() public {
        _deploy();
    }

    function testCreateStoresRootAtEpochOne() public {
        bytes32 id = _gate();
        GateRegistry.Gate memory gate = registry.getGate(id);
        require(gate.issuer == issuer && gate.epoch == 1 && gate.root == 111, "gate");
        require(registry.rootAt(id, 1) == 111, "history");
        require(id == registry.gateIdFor(issuer, SALT), "id");
    }

    function testCannotCreateGateForAnotherIssuerWithoutSignature() public {
        vm.expectRevert(GateRegistry.NotIssuer.selector);
        registry.createGate(issuer, SALT, 111, SNAP, POLICY, "");
    }

    function testRelayerCanCreateWithIssuerSignature() public {
        bytes32 structHash = keccak256(abi.encode(registry.CREATE_TYPEHASH(), SALT, uint256(111), SNAP, POLICY));
        bytes memory sig = _sign(ISSUER_KEY, address(registry), "SaesameGateRegistry", structHash);
        bytes32 id = registry.createGate(issuer, SALT, 111, SNAP, POLICY, sig);
        require(registry.getGate(id).issuer == issuer, "issuer");
    }

    function testDuplicateGateRejected() public {
        _gate();
        vm.prank(issuer);
        vm.expectRevert(GateRegistry.GateExists.selector);
        registry.createGate(issuer, SALT, 222, SNAP, POLICY, "");
    }

    function testInvalidContentRejected() public {
        vm.prank(issuer);
        vm.expectRevert(GateRegistry.InvalidRoot.selector);
        registry.createGate(issuer, SALT, 0, SNAP, POLICY, "");
        vm.prank(issuer);
        vm.expectRevert(GateRegistry.InvalidRoot.selector);
        registry.createGate(issuer, SALT, type(uint256).max, SNAP, POLICY, "");
        vm.prank(issuer);
        vm.expectRevert(GateRegistry.InvalidHash.selector);
        registry.createGate(issuer, SALT, 1, bytes32(0), POLICY, "");
    }

    function testAdvanceRequiresIssuerAndCurrentExpectation() public {
        bytes32 id = _gate();
        vm.expectRevert(GateRegistry.NotIssuer.selector);
        registry.advanceRoot(id, 111, 1, 222, SNAP, "");

        vm.prank(issuer);
        registry.advanceRoot(id, 111, 1, 222, SNAP, "");
        require(registry.getGate(id).epoch == 2 && registry.rootAt(id, 2) == 222, "advanced");

        // A concurrent writer holding the old view loses.
        vm.prank(issuer);
        vm.expectRevert(GateRegistry.StaleExpectation.selector);
        registry.advanceRoot(id, 111, 1, 333, SNAP, "");
    }

    function testSignatureCannotBeReplayedAfterNonceMoves() public {
        bytes32 id = _gate();
        bytes32 structHash = keccak256(abi.encode(registry.PAUSE_TYPEHASH(), id, true, uint256(0)));
        bytes memory sig = _sign(ISSUER_KEY, address(registry), "SaesameGateRegistry", structHash);
        registry.setPaused(id, true, sig);
        vm.prank(issuer);
        registry.setPaused(id, false, "");
        vm.expectRevert(GateRegistry.NotIssuer.selector);
        registry.setPaused(id, true, sig);
    }

    function testForeignSignatureRejected() public {
        bytes32 id = _gate();
        bytes32 structHash = keccak256(abi.encode(registry.POLICY_TYPEHASH(), id, keccak256("p2"), uint256(0)));
        bytes memory sig = _sign(OTHER_KEY, address(registry), "SaesameGateRegistry", structHash);
        vm.expectRevert(GateRegistry.NotIssuer.selector);
        registry.setPolicyHash(id, keccak256("p2"), sig);
    }

    function testFuzzStrangersCannotMutate(address stranger, uint256 root) public {
        bytes32 id = _gate();
        if (stranger == issuer) return;
        vm.prank(stranger);
        vm.expectRevert();
        registry.advanceRoot(id, 111, 1, root, SNAP, "");
        vm.prank(stranger);
        vm.expectRevert(GateRegistry.NotIssuer.selector);
        registry.setPaused(id, true, "");
        require(registry.getGate(id).root == 111, "unchanged");
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {IRentalRecord, RecordData, Outcome, Role} from "./interfaces/IRentalRecord.sol";

/// @notice Minimal soulbound interface (https://eips.ethereum.org/EIPS/eip-5192)
interface IERC5192 {
    event Locked(uint256 tokenId);
    event Unlocked(uint256 tokenId);

    function locked(uint256 tokenId) external view returns (bool);
}

/// @title RentalRecord — a portable, verifiable rental history
/// @notice When a Handback lease closes, both the tenant and the landlord receive a
///         non-transferable (soulbound, ERC-5192) ERC-721 token describing how the
///         deposit was settled. A tenant with no credit history can point a future
///         landlord at their address; a landlord's records show how they treat deposits.
/// @dev    Metadata and artwork are generated fully on-chain (no IPFS, no server).
contract RentalRecord is ERC721, IERC5192, IRentalRecord {
    using Strings for uint256;

    /// @notice The only contract allowed to mint. Set once, right after deployment.
    address public escrow;
    address private immutable _deployer;

    uint256 public totalSupply;
    mapping(uint256 tokenId => RecordData) private _records;
    mapping(address owner => uint256[]) private _recordsOf;

    error Soulbound();
    error NotEscrow();
    error AlreadyBound();
    error NotDeployer();
    error ZeroAddress();

    event EscrowBound(address indexed escrow);

    constructor() ERC721("Handback Rental Record", "HRR") {
        _deployer = msg.sender;
    }

    /// @notice One-time link to the escrow contract (avoids a circular constructor dependency).
    function bindEscrow(address escrow_) external {
        if (msg.sender != _deployer) revert NotDeployer();
        if (escrow != address(0)) revert AlreadyBound();
        if (escrow_ == address(0)) revert ZeroAddress();
        escrow = escrow_;
        emit EscrowBound(escrow_);
    }

    // ---------------------------------------------------------------------
    // Minting
    // ---------------------------------------------------------------------

    function mint(address to, RecordData calldata data) external returns (uint256 tokenId) {
        if (msg.sender != escrow) revert NotEscrow();
        unchecked {
            tokenId = ++totalSupply; // ids start at 1; cannot realistically overflow
        }
        _records[tokenId] = data;
        _recordsOf[to].push(tokenId);
        // Plain `_mint`, not `_safeMint`, on purpose: a contract recipient that rejects the
        // ERC-721 callback must never be able to block a lease from closing (DoS), and no
        // callback means no re-entrancy surface.
        _mint(to, tokenId);
        emit Locked(tokenId);
    }

    // ---------------------------------------------------------------------
    // Soulbound behaviour (ERC-5192)
    // ---------------------------------------------------------------------

    function locked(uint256 tokenId) external view returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    /// @dev Block every transfer; only mints (from == 0) are allowed. No burns either:
    ///      a record is a statement of fact about a past lease.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        address from = _ownerOf(tokenId);
        if (from != address(0)) revert Soulbound();
        return super._update(to, tokenId, auth);
    }

    function approve(address, uint256) public pure override {
        revert Soulbound();
    }

    function setApprovalForAll(address, bool) public pure override {
        revert Soulbound();
    }

    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId == type(IERC5192).interfaceId || super.supportsInterface(interfaceId);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function recordOf(uint256 tokenId) external view returns (RecordData memory) {
        _requireOwned(tokenId);
        return _records[tokenId];
    }

    function recordsOf(address owner) external view returns (uint256[] memory) {
        return _recordsOf[owner];
    }

    /// @notice Percentage of the deposit that went back to the tenant, in basis points.
    function returnedBps(uint256 tokenId) public view returns (uint256) {
        RecordData storage r = _records[tokenId];
        if (r.deposit == 0) return 0;
        return (uint256(r.returnedToTenant) * 10_000) / r.deposit;
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        RecordData memory r = _records[tokenId];
        (string memory symbol, uint8 decimals) = _tokenInfo(r.token);
        uint256 bps = returnedBps(tokenId);

        string memory svg = _svg(tokenId, r, symbol, decimals, bps);
        bytes memory json = abi.encodePacked(
            '{"name":"Rental Record #',
            tokenId.toString(),
            '","description":"Soulbound record of how the deposit for Handback lease #',
            uint256(r.leaseId).toString(),
            ' was settled.","image":"data:image/svg+xml;base64,',
            Base64.encode(bytes(svg)),
            '","attributes":[',
            _attributes(r, symbol, decimals, bps),
            "]}"
        );
        return string.concat("data:application/json;base64,", Base64.encode(json));
    }

    // ---------------------------------------------------------------------
    // Rendering helpers
    // ---------------------------------------------------------------------

    function _attributes(RecordData memory r, string memory symbol, uint8 decimals, uint256 bps)
        private
        pure
        returns (bytes memory)
    {
        return abi.encodePacked(
            '{"trait_type":"Role","value":"',
            r.role == Role.Tenant ? "Tenant" : "Landlord",
            '"},{"trait_type":"Outcome","value":"',
            outcomeLabel(r.outcome),
            '"},{"trait_type":"Deposit","value":"',
            _formatUnits(r.deposit, decimals),
            " ",
            symbol,
            '"},{"display_type":"number","trait_type":"Returned to tenant (%)","value":',
            (bps / 100).toString(),
            '},{"display_type":"date","trait_type":"Closed","value":',
            uint256(r.closedAt).toString(),
            "}"
        );
    }

    function _svg(uint256 tokenId, RecordData memory r, string memory symbol, uint8 decimals, uint256 bps)
        private
        pure
        returns (string memory)
    {
        string memory accent = bps == 10_000 ? "#1f7a4d" : bps >= 5_000 ? "#b7791f" : "#b0413e";
        bytes memory head = abi.encodePacked(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" font-family="Inter,sans-serif">',
            '<rect width="400" height="400" fill="#f6f1e7"/>',
            '<rect x="16" y="16" width="368" height="368" fill="none" stroke="#1d2a33" stroke-width="2"/>',
            '<rect x="24" y="24" width="352" height="352" fill="none" stroke="#1d2a33" stroke-width="0.5"/>',
            '<text x="40" y="64" font-size="13" letter-spacing="3" fill="#1d2a33">HANDBACK  RENTAL  RECORD</text>',
            '<text x="360" y="64" font-size="13" text-anchor="end" fill="#1d2a33">No. ',
            tokenId.toString(),
            "</text>",
            '<line x1="40" y1="80" x2="360" y2="80" stroke="#1d2a33" stroke-width="0.5"/>'
        );
        bytes memory body = abi.encodePacked(
            '<text x="40" y="118" font-size="15" fill="#55606a">',
            r.role == Role.Tenant ? "Tenant" : "Landlord",
            " &#183; lease #",
            uint256(r.leaseId).toString(),
            "</text>",
            '<text x="40" y="200" font-size="72" fill="',
            accent,
            '">',
            (bps / 100).toString(),
            '%</text><text x="40" y="228" font-size="15" fill="#55606a">of the deposit returned to the tenant</text>'
        );
        bytes memory foot = abi.encodePacked(
            '<circle cx="318" cy="168" r="38" fill="none" stroke="',
            accent,
            '" stroke-width="2.5"/><circle cx="318" cy="168" r="31" fill="none" stroke="',
            accent,
            '" stroke-width="0.8"/><text x="318" y="174" font-size="16" text-anchor="middle" fill="',
            accent,
            '">',
            bps == 10_000 ? "CLEAN" : "CLOSED",
            "</text>",
            '<line x1="40" y1="262" x2="360" y2="262" stroke="#1d2a33" stroke-width="0.5"/>',
            '<text x="40" y="294" font-size="14" fill="#1d2a33">',
            outcomeLabel(r.outcome),
            "</text>",
            '<text x="40" y="322" font-size="14" fill="#1d2a33">Deposit ',
            _formatUnits(r.deposit, decimals),
            " ",
            symbol,
            '</text><text x="40" y="350" font-size="14" fill="#55606a">Closed ',
            _date(r.closedAt),
            "</text></svg>"
        );
        return string(abi.encodePacked(head, body, foot));
    }

    function outcomeLabel(Outcome o) public pure returns (string memory) {
        if (o == Outcome.ReleasedByLandlord) return "Returned in full by landlord";
        if (o == Outcome.NoClaimFiled) return "No claim filed: auto-refunded";
        if (o == Outcome.ClaimAccepted) return "Claim accepted by tenant";
        if (o == Outcome.ClaimUncontested) return "Claim not contested";
        if (o == Outcome.Settled) return "Dispute settled by agreement";
        if (o == Outcome.Arbitrated) return "Dispute decided by arbiter";
        if (o == Outcome.ArbiterTimeout) return "Arbiter timed out: split 50/50";
        return "Unknown";
    }

    /// @dev Reads symbol/decimals defensively; a misbehaving token can't break tokenURI.
    function _tokenInfo(address token) private view returns (string memory symbol, uint8 decimals) {
        symbol = "TOKEN";
        decimals = 18;
        try IERC20Metadata(token).symbol() returns (string memory s) {
            if (bytes(s).length > 0 && bytes(s).length <= 11) symbol = s;
        } catch {}
        try IERC20Metadata(token).decimals() returns (uint8 d) {
            decimals = d;
        } catch {}
    }

    /// @dev Formats `amount` with two decimal places, e.g. 1234560000 (6 decimals) -> "1,234.56".
    function _formatUnits(uint256 amount, uint8 decimals) private pure returns (string memory) {
        uint256 unit = 10 ** decimals;
        uint256 whole = amount / unit;
        uint256 cents = decimals >= 2 ? (amount % unit) / (10 ** (decimals - 2)) : 0;
        return string.concat(_thousands(whole), ".", cents < 10 ? "0" : "", cents.toString());
    }

    function _thousands(uint256 n) private pure returns (string memory) {
        if (n < 1000) return n.toString();
        string memory rest = (n % 1000).toString();
        if (n % 1000 < 10) rest = string.concat("00", rest);
        else if (n % 1000 < 100) rest = string.concat("0", rest);
        return string.concat(_thousands(n / 1000), ",", rest);
    }

    /// @dev Unix timestamp -> "YYYY-MM-DD" (civil-from-days algorithm, H. Hinnant).
    function _date(uint256 ts) private pure returns (string memory) {
        int256 z = int256(ts / 86400) + 719468;
        int256 era = z / 146097;
        int256 doe = z - era * 146097;
        int256 yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        int256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        int256 mp = (5 * doy + 2) / 153;
        int256 d = doy - (153 * mp + 2) / 5 + 1;
        int256 m = mp < 10 ? mp + 3 : mp - 9;
        int256 y = yoe + era * 400 + (m <= 2 ? int256(1) : int256(0));
        return string.concat(
            uint256(y).toString(),
            m < 10 ? "-0" : "-",
            uint256(m).toString(),
            d < 10 ? "-0" : "-",
            uint256(d).toString()
        );
    }
}

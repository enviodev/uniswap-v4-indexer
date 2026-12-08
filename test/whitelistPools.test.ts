/**
 * Tests for syncWhitelistPools: a token's pricing list holds only pools with
 * real liquidity right now, so spam pools can't grow it. The spam cases copy
 * the ~74k USDC/DRV pools created on Optimism in November 2026.
 */
import { describe, it, expect } from "vitest";
import { BigDecimal } from "envio";
import { CHAIN_CONFIGS } from "../src/utils/chains";
import { syncWhitelistPools } from "../src/utils/whitelistPools";

const bd = (v: string | number) => new BigDecimal(v.toString());
const OP = CHAIN_CONFIGS[10];
const USDC = "10_0x0b2c639c533813f4aa9d7837caf62653d097ff85";
const DRV = "10_0x33800de7e817a70a694f31476313a7c572bba100";
const WBTC = "10_0x68f180fcce6836688e9084f035309e29bf0a2095";
const NATIVE = "10_0x0000000000000000000000000000000000000000";
const USDC_IN_ETH = bd("0.0005"); // ETH at $2,000, so the bar is 200 USDC

function setup(isPreload = false) {
  const rows = new Map<string, { id: string; pools: string[] }>();
  let writes = 0;
  const context = {
    isPreload,
    TokenWhitelistPools: {
      get: async (id: string) => rows.get(id),
      set: (row: { id: string; pools: string[] }) => {
        writes++;
        rows.set(row.id, row);
      },
    },
  } as any;
  const sync = (
    id: string,
    [token0, tvl0, derived0]: [string, string | number, BigDecimal],
    [token1, tvl1, derived1]: [string, string | number, BigDecimal]
  ) =>
    syncWhitelistPools(
      context,
      OP,
      {
        id,
        token0,
        token1,
        totalValueLockedToken0: bd(tvl0),
        totalValueLockedToken1: bd(tvl1),
      },
      derived0,
      derived1
    );
  return { rows, sync, writes: () => writes };
}

describe("syncWhitelistPools", () => {
  it("never lists pools that hold only dust of the token itself", async () => {
    const { rows, sync, writes } = setup();
    for (let i = 0; i < 1000; i++) {
      await sync(`p${i}`, [USDC, 0, USDC_IN_ETH], [DRV, "0.0000099", bd(0)]);
    }
    expect(rows.size).toBe(0);
    expect(writes()).toBe(0);
  });

  it("unlists a pool when its liquidity leaves, so recycled funds can't grow the list", async () => {
    const { rows, sync } = setup();
    for (let i = 0; i < 1000; i++) {
      await sync(`p${i}`, [USDC, 700, USDC_IN_ETH], [DRV, 0, bd(0)]);
      expect(rows.get(DRV)?.pools).toEqual([`p${i}`]);
      await sync(`p${i}`, [USDC, "0.000001", USDC_IN_ETH], [DRV, 0, bd(0)]);
    }
    expect(rows.get(DRV)?.pools).toEqual([]);
  });

  it("lists from a tenth of minimumNativeLocked and writes only on change", async () => {
    const { rows, sync, writes } = setup();
    await sync("p", [USDC, "199.99", USDC_IN_ETH], [DRV, 1, bd(0)]);
    expect(writes()).toBe(0);
    await sync("p", [USDC, 200, USDC_IN_ETH], [DRV, 1, bd(0)]);
    await sync("p", [USDC, 5000, USDC_IN_ETH], [DRV, 1, bd(0)]);
    expect(rows.get(DRV)?.pools).toEqual(["p"]);
    expect(writes()).toBe(1);
  });

  it("keeps no list for tokens with a direct price", async () => {
    const { rows, sync } = setup();
    await sync("eth-usdc", [NATIVE, 100, bd(1)], [USDC, 200000, USDC_IN_ETH]);
    await sync("eth-wbtc", [NATIVE, 100, bd(1)], [WBTC, 3, bd(30)]);
    expect([...rows.keys()]).toEqual([WBTC]);
  });

  it("writes nothing during preload", async () => {
    const { sync, writes } = setup(true);
    await sync("p", [USDC, 5000, USDC_IN_ETH], [DRV, 1, bd(0)]);
    expect(writes()).toBe(0);
  });
});

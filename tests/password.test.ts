import { describe, expect, it } from "vitest";
import { hashPassword, verifyAgainstNothing, verifyPassword } from "@/lib/auth/password";

const TIMEOUT = 60_000;
const PASSWORD = "correct horse battery";

describe("password hashing", () => {
  it(
    "accepts the right password and rejects a wrong one",
    async () => {
      const stored = await hashPassword(PASSWORD);
      expect(await verifyPassword(PASSWORD, stored)).toBe(true);
      expect(await verifyPassword("correct horse batterY", stored)).toBe(false);
    },
    TIMEOUT,
  );

  it(
    "salts every hash and never contains the password",
    async () => {
      const first = await hashPassword(PASSWORD);
      const second = await hashPassword(PASSWORD);
      expect(first).not.toBe(second);
      expect(first.startsWith("scrypt$32768$8$3$")).toBe(true);
      expect(first).not.toContain(PASSWORD);
    },
    TIMEOUT,
  );

  it(
    "returns false for a damaged stored value",
    async () => {
      const stored = await hashPassword(PASSWORD);
      const parts = stored.split("$");
      const badCost = [parts[0], "3", ...parts.slice(2)].join("$");
      for (const bad of ["", "plaintext", "scrypt$32768$8$3$abc", `${stored}$x`, badCost]) {
        expect(await verifyPassword(PASSWORD, bad)).toBe(false);
      }
    },
    TIMEOUT,
  );

  it(
    "never matches when there is no account",
    async () => {
      expect(await verifyAgainstNothing(PASSWORD)).toBe(false);
    },
    TIMEOUT,
  );
});

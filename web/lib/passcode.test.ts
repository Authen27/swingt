import { describe, expect, it } from "vitest";
import { passcodeProblem, signInMessage } from "./passcode";

describe("passcode rules", () => {
  it("accepts 8 to 72 characters that match", () => {
    expect(passcodeProblem("river-lamp-42", "river-lamp-42")).toBeNull();
  });
  it("names the problem in plain words", () => {
    expect(passcodeProblem("short", "short")).toBe("Use at least 8 characters.");
    expect(passcodeProblem("x".repeat(73), "x".repeat(73))).toBe("Use at most 72 characters.");
    expect(passcodeProblem("river-lamp-42", "river-lamp-43")).toBe("The two passcodes don't match.");
  });
});

describe("sign-in messages", () => {
  it("never says which of email or passcode was wrong", () => {
    expect(signInMessage("Invalid login credentials")).toBe("That email and passcode don't match.");
  });
  it("explains rate limits and keeps other messages", () => {
    expect(signInMessage("Request rate limit reached")).toBe("Too many attempts. Wait a few minutes, then try again.");
    expect(signInMessage("Email not confirmed")).toBe("Email not confirmed");
  });
});

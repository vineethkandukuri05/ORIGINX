import { describe, expect, it } from "vitest";
import { CONTENT_ALLOWED, isRequest } from "../src/shared/messages";
import { riskStyle } from "../src/shared/risk";

const GID = "18c0000000000aaa";

describe("isRequest", () => {
  it.each([
    { type: "auth/login" },
    { type: "auth/logout" },
    { type: "me" },
    { type: "settings/update", auto_scan: false },
    { type: "settings/update", scan_new: true },
    { type: "scan/status" },
    { type: "scan/backfill", action: "pause" },
    { type: "emails/list", page: 1 },
    { type: "emails/list", page: 3, risk: "HIGH" },
    { type: "emails/latest" },
    { type: "email/get", gmailId: GID },
    { type: "email/rescan", gmailId: GID },
    { type: "account/delete" },
    { type: "panel/open", gmailId: GID },
  ])("accepts %j", (m) => expect(isRequest(m)).toBe(true));

  it.each([
    null,
    "me",
    42,
    { type: "nope" },
    { type: "email/get", gmailId: "abc<script>" },
    { type: "email/get", gmailId: "ABCDEF0123456789" },
    { type: "email/get" },
    { type: "emails/list", page: -1 },
    { type: "emails/list", page: 1.5 },
    { type: "emails/list", page: 1, risk: "SCARY" },
    { type: "scan/backfill", action: "delete" },
    { type: "settings/update", auto_scan: "yes" },
    { type: "settings/update" },
    { type: "me", extra: 1 },
  ])("rejects %j", (m) => expect(isRequest(m)).toBe(false));
});

it("content scripts may only ask about emails, inbox badges and open the panel", () => {
  expect([...CONTENT_ALLOWED].sort()).toEqual(["email/get", "email/rescan", "panel/open", "threads/get"]);
});

it("risk colours", () => {
  expect(riskStyle("SAFE").label).toBe("Safe");
  expect(riskStyle("CRITICAL").hex).toBe("#ef4444");
  expect(new Set(["SAFE", "LOW", "MEDIUM", "HIGH", "CRITICAL"].map((c) => riskStyle(c as never).hex)).size).toBe(5);
});

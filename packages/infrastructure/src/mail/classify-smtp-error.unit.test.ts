import { MailError } from "@sta/application";
import { describe, expect, it } from "vitest";
import { classifySmtpError } from "./classify-smtp-error.js";

/** An error shaped like the ones Nodemailer rejects with (research R11, spike findings). */
function smtpError(fields: {
  code?: string;
  responseCode?: number;
  response?: string;
  message?: string;
  rejected?: string[];
  rejectedErrors?: { responseCode?: number; response?: string; recipient?: string }[];
}): Error {
  const error = new Error(fields.message ?? "Mail command failed") as Error & Record<string, unknown>;
  for (const [key, value] of Object.entries(fields)) if (key !== "message") error[key] = value;
  if (fields.rejectedErrors !== undefined)
    error.rejectedErrors = fields.rejectedErrors.map((entry) =>
      Object.assign(new Error(entry.response ?? "refused"), { code: "EENVELOPE", ...entry }),
    );
  return error;
}

const ADDRESS = "victim@private.test";

function kindOf(error: Error): string | null {
  const classified = classifySmtpError(error);
  return classified === null ? null : classified.kind;
}

describe("classifySmtpError (research R11 table)", () => {
  it.each(["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"])(
    "%s without a responseCode is temporary",
    (code) => {
      expect(kindOf(smtpError({ code }))).toBe("temporary");
    },
  );

  it.each(["ECONNREFUSED", "ECONNRESET", "EPIPE"])("a dropped connection (%s) is temporary", (code) => {
    expect(kindOf(smtpError({ code }))).toBe("temporary");
  });

  it.each([421, 450, 451, 452])("responseCode %i is temporary", (responseCode) => {
    expect(kindOf(smtpError({ code: "EPROTOCOL", responseCode }))).toBe("temporary");
  });

  it.each([500, 550, 552, 554])("responseCode %i is permanent", (responseCode) => {
    expect(kindOf(smtpError({ code: "EPROTOCOL", responseCode }))).toBe("permanent");
  });

  it("EENVELOPE where every recipient got 5xx is permanent: all recipients refused", () => {
    const error = smtpError({
      code: "EENVELOPE",
      responseCode: 550,
      rejected: [ADDRESS, "b@private.test"],
      rejectedErrors: [
        { responseCode: 550, recipient: ADDRESS },
        { responseCode: 553, recipient: "b@private.test" },
      ],
    });

    const classified = classifySmtpError(error);

    expect(classified).toBeInstanceOf(MailError);
    expect(classified).toMatchObject({ kind: "permanent", reason: "all recipients refused (5xx)" });
  });

  it("EENVELOPE where any recipient got 4xx is temporary, whatever the others got", () => {
    const error = smtpError({
      code: "EENVELOPE",
      responseCode: 550,
      rejectedErrors: [
        { responseCode: 550, recipient: ADDRESS },
        { responseCode: 451, recipient: "b@private.test" },
      ],
    });

    expect(kindOf(error)).toBe("temporary");
  });

  it("EENVELOPE with no rejectedErrors (a sender-level refusal) follows its responseCode", () => {
    expect(kindOf(smtpError({ code: "EENVELOPE", responseCode: 451 }))).toBe("temporary");
    expect(kindOf(smtpError({ code: "EENVELOPE", responseCode: 553 }))).toBe("permanent");
  });

  it.each([
    ["EAUTH", 535],
    ["EAUTH", undefined],
    ["EMESSAGE", undefined],
    ["ENOTFOUND_SOMETHING_NEW", undefined],
    [undefined, undefined],
  ])("%s (responseCode %s) is unclassified", (code, responseCode) => {
    const fields: { code?: string; responseCode?: number } = {};
    if (code !== undefined) fields.code = code;
    if (responseCode !== undefined) fields.responseCode = responseCode;
    expect(classifySmtpError(smtpError(fields))).toBeNull();
  });

  it("anything that is not an error object is unclassified", () => {
    expect(classifySmtpError("ESOCKET")).toBeNull();
    expect(classifySmtpError(null)).toBeNull();
    expect(classifySmtpError(undefined)).toBeNull();
  });

  it("a responseCode outside 4xx/5xx does not classify a code that is otherwise unknown", () => {
    expect(classifySmtpError(smtpError({ code: "EPROTOCOL", responseCode: 250 }))).toBeNull();
  });

  it("M5: no reason contains an address or text from the error's message or response", () => {
    const leaky = `<${ADDRESS}>: Recipient address rejected: secret body text`;
    const errors = [
      smtpError({ code: "ESOCKET", message: leaky }),
      smtpError({ code: "ECONNECTION", message: leaky, response: leaky }),
      smtpError({ code: "EPROTOCOL", responseCode: 451, message: leaky, response: leaky }),
      smtpError({ code: "EPROTOCOL", responseCode: 554, message: leaky, response: leaky }),
      smtpError({
        code: "EENVELOPE",
        responseCode: 550,
        message: leaky,
        response: leaky,
        rejected: [ADDRESS],
        rejectedErrors: [{ responseCode: 550, response: leaky, recipient: ADDRESS }],
      }),
      smtpError({
        code: "EENVELOPE",
        responseCode: 450,
        message: leaky,
        rejectedErrors: [{ responseCode: 450, response: leaky, recipient: ADDRESS }],
      }),
    ];

    for (const error of errors) {
      const classified = classifySmtpError(error);
      expect(classified).not.toBeNull();
      const reason = classified?.reason ?? "";
      expect(reason).not.toContain(ADDRESS);
      expect(reason).not.toContain("@");
      expect(reason).not.toContain("secret");
      expect(reason).not.toContain("Recipient address rejected");
      expect(classified?.message).toBe(reason);
    }
  });
});

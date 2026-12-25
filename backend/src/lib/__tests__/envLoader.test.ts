import { describe, expect, it } from "vitest";
// @ts-expect-error JS script module without declaration file
import { parseEnvContent } from "../../../scripts/envLoader.mjs";

describe("envLoader.mjs parseEnvContent", () => {
  it("handles UTF-8 BOM, Windows CRLF, export prefix, Base64 == padding, and quoted # values", () => {
    const raw =
      "\uFEFF# Full line comment\r\n" +
      "export ENCRYPTION_KEY=\"abc123+def/456==\"\r\n" +
      "HASH_WITH_POUND='foo#bar=baz'\r\n" +
      "JSON_KEYRING={\"k1\":\"0123456789abcdef\"}\r\n" +
      "UNQUOTED_COMMENT=hello # trailing comment\r\n";

    const parsed = parseEnvContent(raw);
    expect(parsed.ENCRYPTION_KEY).toBe("abc123+def/456==");
    expect(parsed.HASH_WITH_POUND).toBe("foo#bar=baz");
    expect(parsed.JSON_KEYRING).toBe('{"k1":"0123456789abcdef"}');
    expect(parsed.UNQUOTED_COMMENT).toBe("hello");
  });
});

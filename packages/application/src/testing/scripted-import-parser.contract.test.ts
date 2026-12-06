import { describe, expect, it } from "vitest";
import { ImportParseError } from "../ports/import-parser.js";
import { describeImportParserContract, IMPORT_PARSER_FIXTURES as F } from "./import-parser.contract.js";
import { ScriptedImportParser } from "./scripted-import-parser.js";

describeImportParserContract({ describe, it, expect }, "ScriptedImportParser", {
  make: () =>
    new ScriptedImportParser()
      .on(F.csv.text, F.csv.rows)
      .on(F.json.text, F.json.rows)
      .on(F.invalidCsv.text, new ImportParseError(2, "wrong number of values"))
      .on(F.invalidJson.text, new ImportParseError(null, "not valid JSON")),
  makeBlocking: () => new ScriptedImportParser().otherwise("block"),
});

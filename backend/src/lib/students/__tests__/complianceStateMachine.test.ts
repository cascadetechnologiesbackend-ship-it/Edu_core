import { describe, expect, it } from "vitest";
import { AADHAAR_NAME_REGEX, UDISE_NO_AADHAAR_SENTINEL } from "@schoolmitra/validators";
import {
  assertTransferSchoolUdiseDistinct,
  evaluateStudentComplianceState,
  formatDateDDMMYYYY,
  normalizePersonNameForParity,
  sanitizeCsvFormulaCell,
} from "../complianceStateMachine";

describe("UDISE+ / PEN / APAAR Compliance State Machine", () => {
  it("allows real South Indian & punctuated Aadhaar names via AADHAAR_NAME_REGEX", () => {
    expect(AADHAAR_NAME_REGEX.test("B. G. Vaibhava")).toBe(true);
    expect(AADHAAR_NAME_REGEX.test("K. S. Rao")).toBe(true);
    expect(AADHAAR_NAME_REGEX.test("D'Souza Maria")).toBe(true);
    expect(AADHAAR_NAME_REGEX.test("Anne-Marie Nair")).toBe(true);
    expect(AADHAAR_NAME_REGEX.test("123 Invalid")).toBe(false);
  });

  it("normalizes case and collapsed whitespace for N/D/G parity", () => {
    expect(normalizePersonNameForParity("  B. G.   Vaibhava ")).toBe("b. g. vaibhava");
    const res = evaluateStudentComplianceState({
      admissionType: "FRESH",
      fullName: "B. G. Vaibhava",
      dob: "2016-05-12",
      gender: "MALE",
      hasAadhaar: true,
      nameAsPerAadhaar: "  b. g.   vaibhava ",
      dobAsPerAadhaar: "2016-05-12",
      genderAsPerAadhaar: "male",
      penNumber: "12345678901",
      udiseTransferStatus: "NOT_APPLICABLE",
      apaarConsentStatus: "GRANTED",
      apaarId: null,
    });
    expect(res.demographicParityStatus).toBe("MATCHED");
    expect(res.penStatus).toBe("VERIFIED");
    expect(res.udiseTransferStatus).toBe("NOT_APPLICABLE");
    expect(res.apaarIdStatus).toBe("PENDING"); // ready to queue for SDMS
  });

  it("handles TRANSFER student Dropbox lifecycle (waiting -> imported)", () => {
    const waiting = evaluateStudentComplianceState({
      admissionType: "TRANSFER",
      fullName: "Aarav Sharma",
      dob: "2015-08-01",
      gender: "MALE",
      hasAadhaar: true,
      nameAsPerAadhaar: "Aarav Sharma",
      dobAsPerAadhaar: "2015-08-01",
      genderAsPerAadhaar: "MALE",
      penNumber: "22334455667",
      udiseTransferStatus: "WAITING_PREVIOUS_SCHOOL_DROPBOX",
      apaarConsentStatus: "GRANTED",
      apaarId: null,
    });
    expect(waiting.penStatus).toBe("PENDING_SDMS_IMPORT");
    expect(waiting.apaarIdStatus).toBe("NOT_REQUESTED");

    const imported = evaluateStudentComplianceState({
      ...{
        admissionType: "TRANSFER" as const,
        fullName: "Aarav Sharma",
        dob: "2015-08-01",
        gender: "MALE",
        hasAadhaar: true,
        nameAsPerAadhaar: "Aarav Sharma",
        dobAsPerAadhaar: "2015-08-01",
        genderAsPerAadhaar: "MALE",
        penNumber: "22334455667",
        apaarConsentStatus: "GRANTED" as const,
        apaarId: null,
      },
      udiseTransferStatus: "IMPORTED_IN_UDISE",
    });
    expect(imported.penStatus).toBe("VERIFIED");
    expect(imported.apaarIdStatus).toBe("PENDING");
  });

  it("marks CONSENT_REFUSED with zero penalty and GENERATED when 12-digit APAAR exists", () => {
    const refused = evaluateStudentComplianceState({
      admissionType: "FRESH",
      fullName: "Meera Nair",
      dob: "2017-01-10",
      gender: "FEMALE",
      hasAadhaar: true,
      nameAsPerAadhaar: "Meera Nair",
      dobAsPerAadhaar: "2017-01-10",
      genderAsPerAadhaar: "FEMALE",
      penNumber: "99887766554",
      udiseTransferStatus: "NOT_APPLICABLE",
      apaarConsentStatus: "OPTED_OUT",
      apaarId: null,
    });
    expect(refused.apaarIdStatus).toBe("CONSENT_REFUSED");

    const generated = evaluateStudentComplianceState({
      admissionType: "FRESH",
      fullName: "Meera Nair",
      dob: "2017-01-10",
      gender: "FEMALE",
      hasAadhaar: true,
      nameAsPerAadhaar: "Meera Nair",
      dobAsPerAadhaar: "2017-01-10",
      genderAsPerAadhaar: "FEMALE",
      penNumber: "99887766554",
      udiseTransferStatus: "NOT_APPLICABLE",
      apaarConsentStatus: "GRANTED",
      apaarId: "123456789012",
    });
    expect(generated.apaarIdStatus).toBe("GENERATED");
  });

  it("flags DEMOGRAPHIC_MISMATCH and emits 999999999999 sentinel when hasAadhaar is false", () => {
    const mismatch = evaluateStudentComplianceState({
      admissionType: "FRESH",
      fullName: "Rohan Verma",
      dob: "2016-02-02",
      gender: "MALE",
      hasAadhaar: true,
      nameAsPerAadhaar: "Rohan Varma",
      dobAsPerAadhaar: "2016-02-02",
      genderAsPerAadhaar: "MALE",
      penNumber: "11223344556",
      udiseTransferStatus: "NOT_APPLICABLE",
      apaarConsentStatus: "GRANTED",
      apaarId: null,
    });
    expect(mismatch.demographicParityStatus).toBe("MISMATCH");
    expect(mismatch.apaarIdStatus).toBe("DEMOGRAPHIC_MISMATCH");

    const noAadhaar = evaluateStudentComplianceState({
      admissionType: "FRESH",
      fullName: "Rohan Verma",
      dob: "2016-02-02",
      gender: "MALE",
      hasAadhaar: false,
      nameAsPerAadhaar: null,
      dobAsPerAadhaar: null,
      genderAsPerAadhaar: null,
      penNumber: "11223344556",
      udiseTransferStatus: "NOT_APPLICABLE",
      apaarConsentStatus: "NOT_COLLECTED",
      apaarId: null,
    });
    expect(noAadhaar.sdmsAadhaarExportValue).toBe(UDISE_NO_AADHAAR_SENTINEL);
    expect(noAadhaar.demographicParityStatus).toBe("UNCHECKED");
  });

  it("rejects same-school UDISE code on TRANSFER admissions", () => {
    expect(() =>
      assertTransferSchoolUdiseDistinct({
        admissionType: "TRANSFER",
        previousSchoolUdiseCode: "29190100101",
        currentSchoolUdiseCode: "29190100101",
      }),
    ).toThrow(/cannot match/i);

    expect(() =>
      assertTransferSchoolUdiseDistinct({
        admissionType: "TRANSFER",
        previousSchoolUdiseCode: "291901001",
        currentSchoolUdiseCode: "29190100101",
      }),
    ).toThrow(/11 numeric digits/i);

    expect(() =>
      assertTransferSchoolUdiseDistinct({
        admissionType: "FRESH",
        previousSchoolUdiseCode: "29190100101",
        currentSchoolUdiseCode: "29190100101",
      }),
    ).not.toThrow();
  });

  it("sanitizes CSV formula injection cells and formats DD/MM/YYYY dates", () => {
    expect(sanitizeCsvFormulaCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeCsvFormulaCell("+SUM(A1:A2)")).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvFormulaCell("12345678901")).toBe("12345678901");
    expect(sanitizeCsvFormulaCell("12/05/2016")).toBe("12/05/2016");
    expect(formatDateDDMMYYYY("2016-05-12")).toBe("12/05/2016");
  });
});

const assert = require("node:assert/strict");

const scanner = require("../extension/src/scanner.js");

const tests = [
  {
    name: "detects high-confidence emails",
    run() {
      const findings = scanner.scan("Please contact max@example.com today.");
      assert.equal(findings.length, 1);
      assert.equal(findings[0].type, "email");
      assert.equal(findings[0].confidence_label, "high");
    }
  },
  {
    name: "detects phone numbers with context",
    run() {
      const findings = scanner.scan("Telefon: +49 151 23456789");
      assert.equal(findings.some((finding) => finding.type === "phone"), true);
    }
  },
  {
    name: "does not treat order number as phone",
    run() {
      const findings = scanner.scan("Order 49302184 is delayed.");
      const cleaned = scanner.applyReplacements("Order 49302184 is delayed.", findings);
      assert.equal(findings.some((finding) => finding.type === "phone"), false);
      assert.equal(findings.some((finding) => finding.type === "business_id"), true);
      assert.equal(cleaned, "Order [order ID removed] is delayed.");
    }
  },
  {
    name: "does not treat standalone dates as phone numbers",
    run() {
      const findings = scanner.scan("22.06.2026 Candidate Max Mueller applied yesterday.");
      assert.equal(findings.some((finding) => finding.type === "phone"), false);
    }
  },
  {
    name: "does not treat tax IDs as phone numbers",
    run() {
      const findings = scanner.scan("Tax ID: 12 345 678 901");
      assert.equal(findings.some((finding) => finding.type === "phone"), false);
    }
  },
  {
    name: "detects valid IBAN",
    run() {
      const findings = scanner.scan("IBAN DE89 3704 0044 0532 0130 00");
      assert.equal(findings.some((finding) => finding.type === "iban" && finding.confidence_label === "high"), true);
    }
  },
  {
    name: "replaces IBAN label and value together",
    run() {
      const text = "IBAN DE89 3704 0044 0532 0130 00";
      const cleaned = scanner.applyReplacements(text, scanner.scan(text));
      assert.equal(cleaned, "[IBAN removed]");
    }
  },
  {
    name: "keeps explicit invalid IBAN values above card-like overlaps",
    run() {
      const text = [
        "Bank details for salary payment:",
        "IBAN: DE00 1234 5678 9012 3456 78",
        "BIC: TESTDEFFXXX",
        "",
        "Backup bank account:",
        "IBAN: DE99 5001 0517 5407 3249 31",
        "BIC: INGDDEFFXXX"
      ].join("\n");
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);
      const ibanFindings = findings.filter((finding) => finding.type === "iban");

      assert.equal(ibanFindings.length, 2);
      assert.equal(ibanFindings.every((finding) => finding.confidence_label === "high"), true);
      assert.equal(findings.some((finding) => finding.type === "credit_card"), false);
      assert.equal((cleaned.match(/IBAN: \[IBAN removed\]/g) || []).length, 2);
      assert.equal(cleaned.includes("[card number removed]"), false);
      assert.equal(cleaned.includes("BIC: TESTDEFFXXX"), false);
      assert.equal(cleaned.includes("BIC: INGDDEFFXXX"), false);
      assert.equal((cleaned.match(/BIC: \[BIC removed\]/g) || []).length, 2);
    }
  },
  {
    name: "keeps explicit IBAN with non-breaking spaces above card-like overlaps",
    run() {
      const text = "IBAN: DE99\u00a05001\u00a00517\u00a05407\u00a03249\u00a031";
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(findings.some((finding) => finding.type === "iban" && finding.confidence_label === "high"), true);
      assert.equal(findings.some((finding) => finding.type === "credit_card"), false);
      assert.equal(cleaned, "IBAN: [IBAN removed]");
    }
  },
  {
    name: "does not classify same-line IBAN digits as credit cards",
    run() {
      const findings = scanner.detectors.detectCreditCards("IBAN: DE99 5001 0517 5407 3249 31");
      assert.equal(findings.length, 0);
    }
  },
  {
    name: "detects card numbers with Luhn validation",
    run() {
      const findings = scanner.scan("Payment card 4111 1111 1111 1111");
      assert.equal(findings.some((finding) => finding.type === "credit_card"), true);
    }
  },
  {
    name: "detects date of birth only with birth context",
    run() {
      const dob = scanner.scan("Date of birth: 12.04.1991");
      const meeting = scanner.scan("Meeting date: 12.04.2026");

      assert.equal(dob.some((finding) => finding.type === "date_of_birth"), true);
      assert.equal(meeting.some((finding) => finding.type === "date_of_birth"), false);
    }
  },
  {
    name: "detects person names only with identity context",
    run() {
      const candidate = scanner.scan("Candidate Max Mueller applied yesterday.");
      const applicant = scanner.scan("Applicant: Anna Schmidt");
      const selfIntro = scanner.scan("My name is Ruslan Bilous");
      const fullName = scanner.scan("Full name: Anna Sophie Müller");
      const contact = scanner.scan("Contact: Ruslan Bilous");
      const falsePositive = scanner.scan("Please update my employee profile with the following information.");
      const report = scanner.scan("Monday Morning Report is ready.");
      const project = scanner.scan("Project Phoenix is hiring.");

      assert.equal(candidate.some((finding) => finding.type === "person_name" && finding.confidence_label === "high"), true);
      assert.equal(applicant.some((finding) => finding.type === "person_name" && finding.value === "Anna Schmidt"), true);
      assert.equal(selfIntro.some((finding) => finding.type === "person_name" && finding.value === "Ruslan Bilous"), true);
      assert.equal(fullName.some((finding) => finding.type === "person_name" && finding.value === "Anna Sophie Müller"), true);
      assert.equal(contact.some((finding) => finding.type === "person_name" && finding.confidence_label === "medium"), true);
      assert.equal(falsePositive.some((finding) => finding.type === "person_name"), false);
      assert.equal(report.some((finding) => finding.type === "person_name"), false);
      assert.equal(project.some((finding) => finding.type === "person_name"), false);
    }
  },
  {
    name: "detects comma-separated person name lists",
    run() {
      const findings = scanner.scan("Anton Chehov, Sergey Lazar, Albert Enstain");
      const names = findings.filter((finding) => finding.type === "person_name").map((finding) => finding.value);

      assert.deepEqual(names, ["Anton Chehov", "Sergey Lazar", "Albert Enstain"]);
      assert.equal(findings.every((finding) => finding.confidence_label === "medium"), true);
    }
  },
  {
    name: "cleans repeated contact names without leaving name tails",
    run() {
      const text = [
        "22.06.2026 Candidate Max Mueller applied yesterday.",
        "My name is Ruslan Bilous",
        "Applicant: Anna Schmidt",
        "Anton Chehov, Sergey Lazar, Albert Enstain",
        "Contact: Ruslan Bilous Contact: Ruslan Bilous Contact: Ruslan Bilous",
        "Contact: Ruslan Bilous, Contact: Ruslan Bilous, Contact: Ruslan Bilous"
      ].join(" ");
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(findings.some((finding) => finding.type === "phone"), false);
      assert.equal(cleaned.includes("Max Mueller"), false);
      assert.equal(cleaned.includes("Ruslan Bilous"), false);
      assert.equal(cleaned.includes("Anna Schmidt"), false);
      assert.equal(cleaned.includes("Anton Chehov"), false);
      assert.equal(cleaned.includes("Sergey Lazar"), false);
      assert.equal(cleaned.includes("Albert Enstain"), false);
      assert.equal(cleaned.includes("22.06.2026"), true);
    }
  },
  {
    name: "does not consume next line labels as part of person names",
    run() {
      const text = "Client name: Markus Schneider\nClient email: markus@example.com";
      const findings = scanner.scan(text);
      const nameFinding = findings.find((finding) => finding.type === "person_name");
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(nameFinding.value, "Markus Schneider");
      assert.equal(cleaned.includes("Client email:"), true);
      assert.equal(cleaned.includes("Markus Schneider"), false);
    }
  },
  {
    name: "replaces person names with candidate alias",
    run() {
      const text = "Full name: Anna Sophie Müller has email max@example.com.";
      const cleaned = scanner.applyReplacements(text, scanner.scan(text));

      assert.equal(cleaned.includes("Anna Sophie Müller"), false);
      assert.equal(cleaned.includes("[Candidate A]"), true);
      assert.equal(cleaned.includes("[email removed]"), true);
    }
  },
  {
    name: "applies replacements from the end of the text",
    run() {
      const text = "Email max@example.com and call +49 151 23456789.";
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(cleaned.includes("max@example.com"), false);
      assert.equal(cleaned.includes("+49 151 23456789"), false);
      assert.equal(cleaned.includes("[email removed]"), true);
      assert.equal(cleaned.includes("[phone removed]"), true);
    }
  },
  {
    name: "assigns stable aliases to distinct person names",
    run() {
      const text = [
        "The booking was originally made by Daniel Weber.",
        "The account belongs to Lisa Maria Hoffmann.",
        "The client connected to this case is Jonas Richter.",
        "Best regards,",
        "Lisa"
      ].join("\n");
      const cleaned = scanner.applyReplacements(text, scanner.scan(text));

      assert.equal(cleaned.includes("Daniel Weber"), false);
      assert.equal(cleaned.includes("Lisa Maria Hoffmann"), false);
      assert.equal(cleaned.includes("Jonas Richter"), false);
      assert.equal((cleaned.match(/\[Candidate A\]/g) || []).length, 1);
      assert.equal((cleaned.match(/\[Candidate B\]/g) || []).length, 2);
      assert.equal((cleaned.match(/\[Candidate C\]/g) || []).length, 1);
    }
  },
  {
    name: "keeps aliases stable across short and long forms of the same person",
    run() {
      const text = "My full legal name is Anna Sophie Müller, although most colleagues know me as Anna Müller.";
      const cleaned = scanner.applyReplacements(text, scanner.scan(text));

      assert.equal(cleaned.includes("Anna Sophie Müller"), false);
      assert.equal(cleaned.includes("Anna Müller"), false);
      assert.equal((cleaned.match(/\[Candidate A\]/g) || []).length, 2);
      assert.equal(cleaned.includes("[Candidate B]"), false);
    }
  },
  {
    name: "replaces markdown mailto links as a single email finding",
    run() {
      const text = "Private email: [anna@example.com](mailto:anna@example.com)";
      const cleaned = scanner.applyReplacements(text, scanner.scan(text));

      assert.equal(cleaned, "Private email: [email removed]");
      assert.equal(cleaned.includes("mailto:"), false);
    }
  },
  {
    name: "detects labeled address blocks and inline addresses",
    run() {
      const text = [
        "Home address:",
        "Kaiserstraße 24",
        "44135 Dortmund",
        "Germany",
        "",
        "Client address: Hansastraße 12, 44137 Dortmund, Germany"
      ].join("\n");
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);
      const addressFindings = findings.filter((finding) => finding.type === "address");

      assert.equal(addressFindings.length, 2);
      assert.equal(cleaned.includes("Kaiserstraße"), false);
      assert.equal(cleaned.includes("Hansastraße"), false);
      assert.equal((cleaned.match(/\[address removed\]/g) || []).length, 2);
    }
  },
  {
    name: "detects labeled BIC, card security and government IDs",
    run() {
      const text = [
        "BIC: TESTDEFFXXX",
        "Expiration date: 12/29",
        "CVV: 123",
        "Passport number: C01X23456",
        "National ID number: TEST-AD-1989-4455",
        "Tax ID: 12 345 678 901"
      ].join("\n");
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(findings.some((finding) => finding.type === "bank_code"), true);
      assert.equal(findings.some((finding) => finding.type === "card_security_code"), true);
      assert.equal(findings.some((finding) => finding.type === "card_expiration"), true);
      assert.equal(findings.filter((finding) => finding.type === "government_id").length, 3);
      assert.equal(cleaned.includes("TESTDEFFXXX"), false);
      assert.equal(cleaned.includes("12/29"), false);
      assert.equal(cleaned.includes("C01X23456"), false);
      assert.equal(cleaned.includes("TEST-AD-1989-4455"), false);
      assert.equal(cleaned.includes("12 345 678 901"), false);
    }
  },
  {
    name: "detects labeled credentials and connection strings",
    run() {
      const text = [
        "Temporary password: Welcome2026!",
        "VPN username: anna.mueller",
        "API key: sk-test-1234567890abcdefTESTKEY",
        "Database connection string: postgres://admin:secret@localhost:5432/customers"
      ].join("\n");
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(findings.filter((finding) => finding.type === "access_secret").length, 4);
      assert.equal(cleaned.includes("Welcome2026!"), false);
      assert.equal(cleaned.includes("anna.mueller"), false);
      assert.equal(cleaned.includes("sk-test-1234567890abcdefTESTKEY"), false);
      assert.equal(cleaned.includes("postgres://"), false);
    }
  },
  {
    name: "detects natural-language HR finance sensitive data",
    run() {
      const text = [
        "I recently moved to a new apartment at Kaiserstraße 24, 44135 Dortmund.",
        "My full legal name is Anna Sophie Müller, although most colleagues know me as Anna Müller.",
        "I was born on 14 March 1989.",
        "The IBAN is DE00 1234 5678 9012 3456 78, and the BIC is TESTDEFFXXX.",
        "I sometimes use this account for travel expenses: DE99 5001 0517 5407 3249 31.",
        "It is valid until 12/29.",
        "I was also asked to enter the three digits 123 from the back of the card.",
        "My passport number is C01X23456, and the tax number that appears on my documents is 12 345 678 901.",
        "Temporary VPN access still uses the username anna.mueller, because I received a temporary password from IT: Welcome2026!",
        "Our client Markus Schneider sent an invoice number is INV-2026-00481 and ticket ID is HR-88421.",
        "Best regards,",
        "Anna"
      ].join("\n");
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(cleaned.includes("Kaiserstraße 24"), false);
      assert.equal(cleaned.includes("Anna Sophie Müller"), false);
      assert.equal(cleaned.includes("Anna Müller"), false);
      assert.equal(cleaned.includes("14 March 1989"), false);
      assert.equal(cleaned.includes("DE00 1234"), false);
      assert.equal(cleaned.includes("DE99 5001"), false);
      assert.equal(cleaned.includes("TESTDEFFXXX"), false);
      assert.equal(cleaned.includes("12/29"), false);
      assert.equal(cleaned.includes("three digits 123"), false);
      assert.equal(cleaned.includes("C01X23456"), false);
      assert.equal(cleaned.includes("12 345 678 901"), false);
      assert.equal(cleaned.includes("anna.mueller"), false);
      assert.equal(cleaned.includes("Welcome2026!"), false);
      assert.equal(cleaned.includes("Markus Schneider"), false);
      assert.equal(cleaned.includes("INV-2026-00481"), false);
      assert.equal(cleaned.includes("HR-88421"), false);
      assert.equal(cleaned.includes("invoice number is [invoice ID removed]"), true);
      assert.equal(cleaned.includes("ticket ID is [ticket ID removed]"), true);
      assert.equal(cleaned.endsWith("Best regards,\n[Candidate A]"), true);
    }
  },
  {
    name: "prefers full database connection strings over embedded emails",
    run() {
      const text = "Database connection string: postgres://admin:anna.mueller.test@example.com:5432/customers";
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(findings.some((finding) => finding.type === "access_secret" && finding.value.startsWith("postgres://")), true);
      assert.equal(cleaned, "Database connection string: [database connection removed]");
    }
  },
  {
    name: "detects varied support refund sensitive data",
    run() {
      const text = [
        "The booking was originally made by Daniel Weber from our operations team.",
        "The account belongs to Lisa Maria Hoffmann, and the transfer details were written in my banking app as DE89 3704 0044 0532 0130 00 with COBADEFFXXX shown underneath.",
        "The card starts with 4242 and the full sequence is 4242 4242 4242 4242.",
        "It expires in November 2029.",
        "The website also asked for the three security digits from the back, which were 321.",
        "The correct place is Brückstraße 17, 44135 Dortmund, Germany.",
        "My username is l.hoffmann, and the temporary access code I received yesterday was ResetMe-2026!.",
        "The old one, WelcomeBack#44, should no longer work.",
        "The full document number on the scan is P12345678.",
        "My tax document also shows the number 98 765 432 109.",
        "The client connected to this case is Jonas Richter from Example Logistics.",
        "His delivery location was Speicherstadt 5, 20457 Hamburg.",
        "The reference “CASE-2026-7712” and the package number “PKG-884-110” are only internal tracking numbers.",
        "Best regards,",
        "Lisa"
      ].join("\n");
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(cleaned.includes("Daniel Weber"), false);
      assert.equal(cleaned.includes("Lisa Maria Hoffmann"), false);
      assert.equal(cleaned.includes("DE89 3704"), false);
      assert.equal(cleaned.includes("COBADEFFXXX"), false);
      assert.equal(cleaned.includes("4242 4242 4242 4242"), false);
      assert.equal(cleaned.includes("November 2029"), false);
      assert.equal(cleaned.includes("security digits from the back, which were 321"), false);
      assert.equal(cleaned.includes("Brückstraße 17"), false);
      assert.equal(cleaned.includes("l.hoffmann"), false);
      assert.equal(cleaned.includes("ResetMe-2026!"), false);
      assert.equal(cleaned.includes("WelcomeBack#44"), false);
      assert.equal(cleaned.includes("P12345678"), false);
      assert.equal(cleaned.includes("98 765 432 109"), false);
      assert.equal(cleaned.includes("Jonas Richter"), false);
      assert.equal(cleaned.includes("Speicherstadt 5"), false);
      assert.equal(cleaned.includes("CASE-2026-7712"), false);
      assert.equal(cleaned.includes("PKG-884-110"), false);
      assert.equal(cleaned.endsWith("Best regards,\n[Candidate B]"), true);
    }
  },
  {
    name: "detects protective mixed OCR medical login token data",
    run() {
      const text = [
        "After marriage she now uses “Elena Krüger” instead of “Elena Morozova”.",
        "The entrance is through the courtyard behind Schwanenwall 8, 44135 Dortmund.",
        "She said it “runs out in 10/29” and that the small three-digit number was 777.",
        "Patient: Elena Krueger / Morozova",
        "She also gave another contact just in case, her husband Viktor.",
        "Versicherungsnr.: A123456789",
        "Termin: 14.08.2026, Orthopädie Dortmund",
        "Reisepass endet auf K9134.",
        "It looks like C0X9K9134 or maybe C0X9K9I34.",
        "The correct document number is C0X9K9134.",
        "I tried elena.k and elena.krueger, but only elena.krueger worked with the temporary password Sommer!2026.",
        "After that I changed it to Krueger-Portal-44.",
        "reset URL containing token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test.demo.signature",
        "Ring bell Krüger/Morozova, second floor left, leave with neighbor Anna Feldmann if nobody opens.",
        "The transfer was made from an account under her previous name, Elena Morozova.",
        "We found a payment from Elena Morozova, amount 349.90 EUR, reference TRIP-HH-2026-17.",
        "Please use the new account my bank gave me last month, the one ending in 4931."
      ].join("\n");
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(cleaned.includes("Elena Krüger"), false);
      assert.equal(cleaned.includes("Elena Morozova"), false);
      assert.equal(cleaned.includes("Schwanenwall 8"), false);
      assert.equal(cleaned.includes("10/29"), false);
      assert.equal(cleaned.includes("777"), false);
      assert.equal(cleaned.includes("Elena Krueger / Morozova"), false);
      assert.equal(cleaned.includes("husband Viktor"), false);
      assert.equal(cleaned.includes("A123456789"), false);
      assert.equal(cleaned.includes("14.08.2026"), false);
      assert.equal(cleaned.includes("Orthopädie Dortmund"), false);
      assert.equal(cleaned.includes("K9134"), false);
      assert.equal(cleaned.includes("C0X9K9134"), false);
      assert.equal(cleaned.includes("C0X9K9I34"), false);
      assert.equal(cleaned.includes("elena.krueger"), false);
      assert.equal(cleaned.includes("Sommer!2026"), false);
      assert.equal(cleaned.includes("Krueger-Portal-44"), false);
      assert.equal(cleaned.includes("eyJhbGci"), false);
      assert.equal(cleaned.includes("Krüger/Morozova"), false);
      assert.equal(cleaned.includes("Anna Feldmann"), false);
      assert.equal(cleaned.includes("previous name, Elena Morozova"), false);
      assert.equal(cleaned.includes("349.90 EUR"), false);
      assert.equal(cleaned.includes("TRIP-HH-2026-17"), false);
      assert.equal(cleaned.includes("4931"), false);
    }
  },
  {
    name: "detects salary and compensation amounts in context",
    run() {
      const text = [
        "Salary: 72,000 EUR",
        "The annual salary is \u20ac85,000.",
        "The monthly gross salary of 4,500 EUR should be in payroll.",
        "Gehalt: 4.500 EUR",
        "Bruttogehalt 65.000 EUR"
      ].join("\n");
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);
      const salaryFindings = findings.filter((finding) => finding.type === "salary");

      assert.equal(salaryFindings.length, 5);
      assert.equal(salaryFindings.every((finding) => finding.confidence_label === "high"), true);
      assert.equal(cleaned.includes("72,000 EUR"), false);
      assert.equal(cleaned.includes("\u20ac85,000"), false);
      assert.equal(cleaned.includes("4,500 EUR"), false);
      assert.equal(cleaned.includes("4.500 EUR"), false);
      assert.equal(cleaned.includes("65.000 EUR"), false);
      assert.equal((cleaned.match(/\[salary removed\]/g) || []).length, 5);
    }
  },
  {
    name: "does not classify ordinary payment amounts as salary",
    run() {
      const text = "We found a payment amount 349.90 EUR for invoice INV-2026-00481.";
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(findings.some((finding) => finding.type === "salary"), false);
      assert.equal(findings.some((finding) => finding.type === "partial_identifier"), true);
      assert.equal(cleaned.includes("[amount removed]"), true);
      assert.equal(cleaned.includes("[salary removed]"), false);
    }
  },
  {
    name: "cleans HR support salary sample without corrupting IBAN or ticket IDs",
    run() {
      const text = [
        "Yesterday I spoke with Martin Keller about his onboarding documents.",
        "He asked us to use his new address in Dortmund: Rheinische Stra\u00dfe 42, 44137 Dortmund, because the old address in Essen is no longer valid.",
        "He can be reached at +49 152 44556677, but he also wrote from his private email [martin.keller.test@example.com](mailto:martin.keller.test@example.com).",
        "For salary payments, Martin said his monthly gross salary should be 3,850 EUR, with an expected net amount of around 2,520 EUR.",
        "He also mentioned a possible yearly bonus of 4,000 EUR and an hourly freelance rate of 42 EUR from his previous contract.",
        "His bank transfer details were copied from the payroll form: DE12 3704 0044 0532 0130 00, with COBADEFFXXX shown below.",
        "For the travel deposit, he used a card ending in 4242, but the screenshot also showed the full number 4242 4242 4242 4242, valid until 11/29, with 321 written next to the signature field.",
        "For identity verification, he said his passport ends in K9134.",
        "Later, he uploaded a scan where the full document number looked like C0X9K9134.",
        "His temporary portal login was martin.keller, and the password was StartNow!2026.",
        "The reset link also contained token=abc.def.testsignature.",
        "Internal references: CASE-2026-7712 and PAYROLL-TICKET-8841 are only ticket numbers."
      ].join("\n");
      const findings = scanner.scan(text);
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(cleaned.includes("Martin Keller"), false);
      assert.equal(cleaned.includes("Martin said"), false);
      assert.equal(cleaned.includes("Rheinische Stra\u00dfe 42"), false);
      assert.equal(cleaned.includes("[address removed], because the old address"), true);
      assert.equal(cleaned.includes("+49 152 44556677"), false);
      assert.equal(cleaned.includes("mailto:"), false);
      assert.equal(cleaned.includes("3,850 EUR"), false);
      assert.equal(cleaned.includes("2,520 EUR"), false);
      assert.equal(cleaned.includes("4,000 EUR"), false);
      assert.equal(cleaned.includes("42 EUR"), false);
      assert.equal(cleaned.includes("DE[salary removed]"), false);
      assert.equal(cleaned.includes("DE12 3704"), false);
      assert.equal(cleaned.includes("COBADEFFXXX"), false);
      assert.equal(cleaned.includes("4242 4242 4242 4242"), false);
      assert.equal(cleaned.includes("11/29"), false);
      assert.equal(cleaned.includes("with 321 written"), false);
      assert.equal(cleaned.includes("K9134"), false);
      assert.equal(cleaned.includes("C0X9K9134"), false);
      assert.equal(cleaned.includes("martin.keller"), false);
      assert.equal(cleaned.includes("StartNow!2026"), false);
      assert.equal(cleaned.includes("abc.def.testsignature"), false);
      assert.equal(cleaned.includes("PAYROLL-TICKET-[salary removed]"), false);
      assert.equal((cleaned.match(/\[salary removed\]/g) || []).length, 4);
      assert.equal(cleaned.includes("[IBAN removed]"), true);
    }
  },
  {
    name: "detects German compact and heavily spaced phone formats without trailing digits",
    run() {
      const text = [
        "+49 15123456789, +49151 23456789, +49 15 12 34 56 78 9",
        "IBAN DE89 3704 0044 0532 0130 00, order #49302. +49151 23456789 +49 15 12 34 56 78 9",
        "+49 151 2345 6789 +49151 23456789 +49 151 23456789"
      ].join("\n\n");

      const findings = scanner.scan(text);
      const phoneFindings = findings.filter((finding) => finding.type === "phone");
      const cleaned = scanner.applyReplacements(text, findings);

      assert.equal(phoneFindings.length, 8);
      assert.equal(cleaned.includes("+49"), false);
      assert.equal(cleaned.includes("+49151"), false);
      assert.equal(cleaned.includes("56 78 9"), false);
    }
  }
];

let passed = 0;

for (const testCase of tests) {
  try {
    testCase.run();
    passed += 1;
    console.log(`ok - ${testCase.name}`);
  } catch (error) {
    console.error(`not ok - ${testCase.name}`);
    console.error(error);
    process.exitCode = 1;
    break;
  }
}

if (process.exitCode !== 1) {
  console.log(`${passed}/${tests.length} tests passed`);
}

(function initSdfScanner(root) {
  "use strict";

  const DetectorType = {
    EMAIL: "email",
    PHONE: "phone",
    IBAN: "iban",
    CREDIT_CARD: "credit_card",
    BUSINESS_ID: "business_id",
    DATE_OF_BIRTH: "date_of_birth",
    PERSON_NAME: "person_name",
    ADDRESS: "address",
    BANK_CODE: "bank_code",
    CARD_SECURITY_CODE: "card_security_code",
    CARD_EXPIRATION: "card_expiration",
    GOVERNMENT_ID: "government_id",
    ACCESS_SECRET: "access_secret",
    HEALTH_ID: "health_id",
    SALARY: "salary",
    PARTIAL_IDENTIFIER: "partial_identifier"
  };

  function confidenceLabel(confidence) {
    if (confidence >= 0.8) return "high";
    if (confidence >= 0.5) return "medium";
    return "low";
  }

  function makeFinding(type, value, start, end, confidence, reason, replacement) {
    return {
      id: `${type}:${start}:${end}:${value}`,
      type,
      value,
      start_index: start,
      end_index: end,
      confidence,
      confidence_label: confidenceLabel(confidence),
      reason,
      suggested_replacement: replacement
    };
  }

  function contextAround(text, start, end, radius = 32) {
    return text.slice(Math.max(0, start - radius), Math.min(text.length, end + radius)).toLowerCase();
  }

  function overlaps(a, b) {
    return a.start_index < b.end_index && b.start_index < a.end_index;
  }

  function dedupeFindings(findings) {
    const sorted = findings
      .filter((finding) => finding.confidence >= 0.5)
      .sort((a, b) => b.confidence - a.confidence || typePriority(b.type) - typePriority(a.type) || a.start_index - b.start_index);
    const selected = [];

    for (const finding of sorted) {
      if (!selected.some((existing) => overlaps(existing, finding))) {
        selected.push(finding);
      }
    }

    return selected.sort((a, b) => a.start_index - b.start_index);
  }

  function typePriority(type) {
    const priorities = {
      [DetectorType.IBAN]: 5,
      [DetectorType.CREDIT_CARD]: 4,
      [DetectorType.ACCESS_SECRET]: 4,
      [DetectorType.GOVERNMENT_ID]: 4,
      [DetectorType.ADDRESS]: 4,
      [DetectorType.BANK_CODE]: 4,
      [DetectorType.CARD_SECURITY_CODE]: 4,
      [DetectorType.CARD_EXPIRATION]: 4,
      [DetectorType.HEALTH_ID]: 4,
      [DetectorType.SALARY]: 3,
      [DetectorType.EMAIL]: 3,
      [DetectorType.PHONE]: 2,
      [DetectorType.DATE_OF_BIRTH]: 2,
      [DetectorType.PARTIAL_IDENTIFIER]: 2,
      [DetectorType.PERSON_NAME]: 1,
      [DetectorType.BUSINESS_ID]: 1
    };
    return priorities[type] || 0;
  }

  function detectEmails(text) {
    const markdownMailtoRegex = /\[[^\]\n]*[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}[^\]\n]*\]\(mailto:[^)]+@[A-Z0-9.-]+\.[A-Z]{2,}\)/gi;
    const regex = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
    const findings = [];
    let match;

    while ((match = markdownMailtoRegex.exec(text))) {
      findings.push(makeFinding(
        DetectorType.EMAIL,
        match[0],
        match.index,
        match.index + match[0].length,
        0.99,
        "Markdown mailto email link",
        "[email removed]"
      ));
    }

    while ((match = regex.exec(text))) {
      findings.push(makeFinding(
        DetectorType.EMAIL,
        match[0],
        match.index,
        match.index + match[0].length,
        0.98,
        "Valid email-like format",
        "[email removed]"
      ));
    }

    return findings;
  }

  function detectIbans(text) {
    const horizontalSpace = String.raw`[ \t\u00a0\u202f]`;
    const ibanSeparator = String.raw`[ \t\u00a0\u202f-]?`;
    const explicitRegex = new RegExp(String.raw`\bIBAN${horizontalSpace}*:${horizontalSpace}*([A-Z]{2}\d{2}(?:${ibanSeparator}[A-Z0-9]){11,30})\b`, "gi");
    const genericRegex = new RegExp(String.raw`\b(?:IBAN${horizontalSpace}*)?[A-Z]{2}\d{2}(?:${ibanSeparator}[A-Z0-9]){11,30}\b`, "gi");
    const findings = [];

    collectIbanMatches(text, explicitRegex, findings, true);
    collectIbanMatches(text, genericRegex, findings, false);

    return findings;
  }

  function collectIbanMatches(text, regex, findings, hasExplicitLabel) {
    let match;

    while ((match = regex.exec(text))) {
      const leftContext = text.slice(Math.max(0, match.index - 12), match.index);
      const sameLineLeftContext = text.slice(Math.max(text.lastIndexOf("\n", match.index - 1) + 1, 0), match.index).toLowerCase();
      const rawValue = hasExplicitLabel ? match[1] : match[0];
      const valueStart = hasExplicitLabel ? match.index + match[0].lastIndexOf(rawValue) : match.index;
      const value = trimIbanValue(rawValue);
      const hasIbanLabel = hasExplicitLabel || /^IBAN[ \t\u00a0\u202f]*/i.test(value) || /\bIBAN(?:[ \t\u00a0\u202f]*(?::|is))?[ \t\u00a0\u202f-]*$/i.test(leftContext) || /\bIBAN\b[^\n]{0,20}$/i.test(sameLineLeftContext);
      const hasBankContext = /\b(iban|bank|account|salary|payment|reimbursement|travel expenses)\b/.test(sameLineLeftContext);
      const compact = value.replace(/^IBAN[ \t\u00a0\u202f]*/i, "").replace(/[ \t\u00a0\u202f-]/g, "");
      if (compact.length < 15 || compact.length > 34) continue;
      const confidence = isValidIban(compact) ? 0.98 : hasIbanLabel ? 0.88 : hasBankContext ? 0.82 : 0.58;
      findings.push(makeFinding(
        DetectorType.IBAN,
        value,
        valueStart,
        valueStart + value.length,
        confidence,
        isValidIban(compact) ? "IBAN checksum is valid" : hasIbanLabel ? "Explicit IBAN label with IBAN-like value" : hasBankContext ? "IBAN-like value near bank/account context" : "IBAN-like format without valid checksum",
        "[IBAN removed]"
      ));
    }
  }

  function trimIbanValue(value) {
    const compact = value.replace(/^IBAN[ \t\u00a0\u202f]*/i, "").replace(/[ \t\u00a0\u202f-]/g, "").toUpperCase();
    const ibanLengths = {
      DE: 22
    };
    const targetLength = ibanLengths[compact.slice(0, 2)];
    if (!targetLength || compact.length <= targetLength) return value;

    let seen = 0;
    for (let index = 0; index < value.length; index += 1) {
      if (/[A-Z0-9]/i.test(value[index])) {
        seen += 1;
      }
      if (seen === targetLength) {
        return value.slice(0, index + 1);
      }
    }

    return value;
  }

  function isValidIban(value) {
    const iban = value.toUpperCase();
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
    const rearranged = iban.slice(4) + iban.slice(0, 4);
    const numeric = rearranged.replace(/[A-Z]/g, (char) => String(char.charCodeAt(0) - 55));
    let remainder = 0;

    for (const digit of numeric) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }

    return remainder === 1;
  }

  function detectCreditCards(text) {
    const regex = /\b(?:\d[ -]?){13,19}\b/g;
    const findings = [];
    let match;

    while ((match = regex.exec(text))) {
      const compact = match[0].replace(/[^\d]/g, "");
      if (compact.length < 13 || compact.length > 19 || !passesLuhn(compact)) continue;
      if (hasSameLineLabelBefore(text, match.index, /\bIBAN\s*:/i)) continue;

      const context = contextAround(text, match.index, match.index + match[0].length);
      const hasPaymentContext = /\b(card|credit|visa|mastercard|payment|pay|karte|kreditkarte)\b/.test(context);
      const confidence = hasPaymentContext ? 0.95 : 0.72;

      findings.push(makeFinding(
        DetectorType.CREDIT_CARD,
        match[0],
        match.index,
        match.index + match[0].length,
        confidence,
        hasPaymentContext ? "Luhn-valid card number with payment context" : "Luhn-valid card-like number",
        "[card number removed]"
      ));
    }

    return findings;
  }

  function hasSameLineLabelBefore(text, index, labelRegex) {
    const lineStart = Math.max(text.lastIndexOf("\n", index - 1) + 1, 0);
    return labelRegex.test(text.slice(lineStart, index));
  }

  function passesLuhn(value) {
    let sum = 0;
    let shouldDouble = false;

    for (let i = value.length - 1; i >= 0; i -= 1) {
      let digit = Number(value[i]);
      if (shouldDouble) {
        digit *= 2;
        if (digit > 9) digit -= 9;
      }
      sum += digit;
      shouldDouble = !shouldDouble;
    }

    return sum % 10 === 0;
  }

  function detectPhones(text) {
    const regex = /(?:\+\d[\d\s().-]{6,28}\d|\b\d{2,5}[\s().-]\d[\d\s().-]{5,22}\d\b)/g;
    const findings = [];
    let match;

    while ((match = regex.exec(text))) {
      const raw = match[0].trim();
      const digits = raw.replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15) continue;

      const context = contextAround(text, match.index, match.index + raw.length);
      const leftContext = text.slice(Math.max(0, match.index - 24), match.index).toLowerCase();
      const hasExplicitPhonePrefix = /^\+/.test(raw);
      const hasNearbyNonPhoneLabel = /\b(iban|card|credit|invoice|order|ticket|version|amount|total|price|eur|euro|rows|tax|tax id|tax number|national id|passport)[\s:#.-]*$/i.test(leftContext);
      if (!hasExplicitPhonePrefix && hasNearbyNonPhoneLabel) continue;
      if (looksLikeDateOrTime(raw)) continue;

      let confidence = 0.55;
      if (hasExplicitPhonePrefix) confidence += 0.2;
      if (/\b(phone|mobile|tel|whatsapp|kontakt|telefon|call)\b/.test(context)) confidence += 0.2;
      if (/[\s().-]/.test(raw)) confidence += 0.05;

      findings.push(makeFinding(
        DetectorType.PHONE,
        raw,
        match.index,
        match.index + raw.length,
        Math.min(confidence, 0.95),
        "Phone-like number with contextual scoring",
        "[phone removed]"
      ));
    }

    return findings;
  }

  function detectBusinessIds(text) {
    const regex = /\b(order|customer|client|invoice|ticket|support|auftrag|kunde|rechnung|reference|case|package)\s*(?:id|number|no\.|#|nr\.)?(?:\s*(?::|is|=|#))?\s*[“"]?([A-Z]{2,10}-(?:[A-Z]{2,10}-)?\d{2,}(?:-[A-Z0-9]{1,12})*|\d{3,}(?:-[A-Z0-9]{1,12})?)[”"]?\b/gi;
    const findings = [];
    let match;

    while ((match = regex.exec(text))) {
      const label = match[1].toLowerCase();
      const value = match[2];
      const start = match.index + match[0].lastIndexOf(value);
      const replacement = label.includes("invoice") || label.includes("rechnung")
        ? "[invoice ID removed]"
        : label.includes("customer") || label.includes("client") || label.includes("kunde")
          ? "[customer ID removed]"
          : label.includes("reference") || label.includes("case")
            ? "[reference ID removed]"
            : label.includes("package")
              ? "[package ID removed]"
          : label.includes("ticket") || label.includes("support")
            ? "[ticket ID removed]"
            : "[order ID removed]";

      findings.push(makeFinding(
        DetectorType.BUSINESS_ID,
        value,
        start,
        start + value.length,
        0.88,
        "Business identifier keyword near number",
        replacement
      ));
    }

    return findings;
  }

  function detectDatesOfBirth(text) {
    const regex = /\b(?:dob|date of birth|birth date|geburtsdatum|born)\s*[:\-]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}[./-]\d{1,2}[./-]\d{1,2})\b/gi;
    const naturalRegex = /\b(?:born|was born)\s+on\s+(\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{4})\b/gi;
    const findings = [];
    let match;

    while ((match = regex.exec(text))) {
      findings.push(makeFinding(
        DetectorType.DATE_OF_BIRTH,
        match[0],
        match.index,
        match.index + match[0].length,
        0.9,
        "Birth-date keyword near date",
        "[date of birth removed]"
      ));
    }

    while ((match = naturalRegex.exec(text))) {
      findings.push(makeFinding(
        DetectorType.DATE_OF_BIRTH,
        match[1],
        match.index + match[0].lastIndexOf(match[1]),
        match.index + match[0].lastIndexOf(match[1]) + match[1].length,
        0.86,
        "Natural-language birth-date context",
        "[date of birth removed]"
      ));
    }

    return findings;
  }

  function detectPersonNames(text) {
    const nameToken = String.raw`\p{Lu}(?:[\p{L}'-]{1,}|\.)`;
    const nameSeparator = String.raw`[ \t]+`;
    const singleName = nameToken;
    const twoPartName = `${nameToken}${nameSeparator}${nameToken}`;
    const twoOrThreePartName = `${twoPartName}(?:${nameSeparator}${nameToken})?`;
    const findings = [];
    const identityRegex = new RegExp(
      String.raw`\b([Cc]andidate|[Aa]pplicant|[Bb]ewerber|[Kk]andidat)\s*[:\-]?\s*(${twoOrThreePartName})\b`,
      "gu"
    );
    const nameRegex = new RegExp(
      String.raw`\b([Mm]y\s+[Nn]ame\s+[Ii]s|[Ff]ull\s+[Nn]ame|[Cc]lient\s+[Nn]ame|[Aa]ccount\s+[Hh]older|[Cc]ardholder|[Nn]ame)\s*[:\-]?\s*(${twoOrThreePartName})\b`,
      "gu"
    );
    const contactRegex = new RegExp(
      String.raw`\b([Cc]ontact|[Aa]nsprechpartner|[Ee]mployee|[Mm]itarbeiter)\s*[:\-]?\s*(${twoPartName})\b`,
      "gu"
    );
    const naturalNameRegex = new RegExp(
      String.raw`\b([Ff]ull\s+[Ll]egal\s+[Nn]ame\s+[Ii]s|[Cc]olleagues\s+[Kk]now\s+[Mm]e\s+[Aa]s|[Cc]lient|[Mm]ade\s+[Bb]y|[Ss]poke\s+[Ww]ith|[Aa]ccount\s+[Bb]elongs\s+[Tt]o|[Cc]ase\s+[Ii]s|[Pp]ayment\s+[Ff]rom|[Pp]revious\s+[Nn]ame,?|[Nn]eighbor)\s*(${twoOrThreePartName})\b`,
      "gu"
    );
    const saidNameRegex = new RegExp(
      String.raw`\b(${singleName})\s+said\b`,
      "gu"
    );
    const familyContactRegex = new RegExp(
      String.raw`\b([Hh]usband|[Ww]ife|[Pp]artner|[Ss]pouse|[Ff]ather|[Mm]other|[Ss]on|[Dd]aughter)\s+(${singleName})\b`,
      "gu"
    );
    const quotedNameRegex = new RegExp(
      String.raw`[“"](${twoOrThreePartName})[”"]\s+(?:instead\s+of|rather\s+than)\s+[“"](${twoOrThreePartName})[”"]`,
      "gu"
    );
    const patientRegex = new RegExp(
      String.raw`\b[Pp]atient\s*:\s*([^\n]+)`,
      "gu"
    );
    const ringBellRegex = new RegExp(
      String.raw`\bRing\s+bell\s+([A-ZÄÖÜ][\p{L}'-]+(?:\/[A-ZÄÖÜ][\p{L}'-]+)*)`,
      "gu"
    );
    const listRegex = new RegExp(
      String.raw`\b${nameToken}${nameSeparator}${nameToken}(?:\s*,\s*${nameToken}${nameSeparator}${nameToken})+\b`,
      "gu"
    );
    const signoffRegex = new RegExp(
      String.raw`\b(?:Best regards|Kind regards|Regards|Mit freundlichen Gr(?:ü|ue)ßen),?\s*\n\s*(${nameToken}(?:${nameSeparator}${nameToken}){0,2})\b`,
      "gu"
    );

    collectPersonNameMatches(text, identityRegex, 0.86, "Person name near explicit identity context", findings);
    collectPersonNameMatches(text, nameRegex, 0.86, "Person name near explicit name context", findings);
    collectPersonNameMatches(text, contactRegex, 0.68, "Person name near contact or employee context", findings);
    collectPersonNameMatches(text, naturalNameRegex, 0.82, "Person name in natural-language identity context", findings);
    collectPersonNameMatches(text, familyContactRegex, 0.64, "Single name near family/contact context", findings);
    collectPersonNameMatches(text, saidNameRegex, 0.58, "Single first name near already personal statement context", findings);
    collectPersonNameMatches(text, signoffRegex, 0.62, "Person name in message signoff", findings);
    collectQuotedNamePairs(text, quotedNameRegex, findings);
    collectPatientNames(text, patientRegex, findings);
    collectPersonNameMatches(text, ringBellRegex, 0.68, "Name or surname on courier bell note", findings);
    collectPersonNameListMatches(text, listRegex, nameToken, findings);

    return findings;
  }

  function collectQuotedNamePairs(text, regex, findings) {
    let match;

    while ((match = regex.exec(text))) {
      for (const name of [match[1], match[2]]) {
        if (!looksLikePersonName(name)) continue;
        const start = match.index + match[0].indexOf(name);
        findings.push(makeFinding(
          DetectorType.PERSON_NAME,
          name,
          start,
          start + name.length,
          0.78,
          "Quoted person name in name-change context",
          "[Candidate A]"
        ));
      }
    }
  }

  function collectPatientNames(text, regex, findings) {
    let match;

    while ((match = regex.exec(text))) {
      const value = match[1].trim();
      if (!value) continue;
      const start = match.index + match[0].lastIndexOf(match[1]) + match[1].search(/\S/);
      findings.push(makeFinding(
        DetectorType.PERSON_NAME,
        value,
        start,
        start + value.length,
        0.88,
        "Patient name line in medical/OCR context",
        "[patient name removed]"
      ));
    }
  }

  function collectPersonNameMatches(text, regex, confidence, reason, findings) {
    let match;

    while ((match = regex.exec(text))) {
      const name = match[2] || match[1];
      if (!looksLikePersonName(name)) continue;

      const start = match.index + match[0].lastIndexOf(name);
      findings.push(makeFinding(
        DetectorType.PERSON_NAME,
        name,
        start,
        start + name.length,
        confidence,
        reason,
        "[Candidate A]"
      ));
    }
  }

  function collectPersonNameListMatches(text, regex, nameToken, findings) {
    const itemRegex = new RegExp(String.raw`${nameToken}[ \t]+${nameToken}`, "gu");
    let listMatch;

    while ((listMatch = regex.exec(text))) {
      itemRegex.lastIndex = 0;
      let itemMatch;

      while ((itemMatch = itemRegex.exec(listMatch[0]))) {
        const name = itemMatch[0];
        if (!looksLikePersonName(name)) continue;

        const start = listMatch.index + itemMatch.index;
        findings.push(makeFinding(
          DetectorType.PERSON_NAME,
          name,
          start,
          start + name.length,
          0.62,
          "Person name in comma-separated name list",
          "[Candidate A]"
        ));
      }
    }
  }

  function looksLikePersonName(value) {
    const tokens = value.split(/\s+/);
    if (tokens.length < 1 || tokens.length > 3) return false;

    const nonNameWords = new Set([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
      "Morning",
      "Evening",
      "Report",
      "Project",
      "Office",
      "Team",
      "Company"
    ]);

    return tokens.every((token) => /^\p{Lu}/u.test(token) && !nonNameWords.has(token));
  }

  function detectNaturalAddresses(text) {
    const streetName = String.raw`(?:[A-ZÄÖÜ][\p{L}.'-]*[ \t]+){0,3}(?:[A-ZÄÖÜ][\p{L}.'-]*(?:straße|strasse|str\.|weg|allee|platz|gasse|ring|damm|stadt|wall)|(?:Straße|Strasse|Str\.))`;
    const regex = new RegExp(String.raw`\b(?:address|apartment|flat|correct place|delivery address|delivery location|entrance|courtyard|behind)[^\n.]{0,120}?\b(${streetName}\s+\d+[A-Z]?(?:,\s*\d{5}\s+[A-ZÄÖÜ][\p{L}.'-]+)?(?:,\s*[A-ZÄÖÜ][\p{L}.'-]+)?)\b`, "giu");
    const findings = [];
    let match;

    while ((match = regex.exec(text))) {
      const value = trimTrailingAddressConnector(match[1]);
      const start = match.index + match[0].lastIndexOf(value);
      findings.push(makeFinding(
        DetectorType.ADDRESS,
        value,
        start,
        start + value.length,
        0.78,
        "Street address near address/apartment/delivery context",
        "[address removed]"
      ));
    }

    return findings;
  }

  function trimTrailingAddressConnector(value) {
    return value.replace(/,\s*(?:because|and|but|so|as)\b$/i, "");
  }

  function detectAddresses(text) {
    const findings = [];
    const lineRegex = /^([^\S\n]*)(home|office|client)[ \t]+address[ \t]*:[ \t]*(.*)$/gim;
    let match;

    while ((match = lineRegex.exec(text))) {
      const inlineValue = match[3].trim();
      if (inlineValue) {
        const valueStart = match.index + match[0].lastIndexOf(match[3]) + match[3].search(/\S/);
        findings.push(makeFinding(
          DetectorType.ADDRESS,
          inlineValue,
          valueStart,
          valueStart + inlineValue.length,
          0.88,
          "Address label with inline address value",
          "[address removed]"
        ));
        continue;
      }

      const valueStart = match.index + match[0].length + 1;
      if (valueStart > text.length) continue;

      const block = collectAddressBlock(text, valueStart);
      if (!block) continue;

      findings.push(makeFinding(
        DetectorType.ADDRESS,
        block.value,
        valueStart,
        valueStart + block.value.length,
        0.88,
        "Address label followed by address block",
        "[address removed]"
      ));
    }

    return findings;
  }

  function collectAddressBlock(text, start) {
    const rest = text.slice(start);
    const lines = rest.split("\n");
    const selected = [];
    let length = 0;

    for (const line of lines) {
      if (!line.trim()) break;
      if (selected.length >= 4) break;
      if (selected.length > 0 && looksLikeFieldLabel(line)) break;

      selected.push(line);
      length += line.length + 1;

      if (/\b[A-ZÄÖÜ][\p{L}.-]+(?:land|many|reich|den|mark|land|ia|y)\b$/u.test(line.trim())) {
        break;
      }
    }

    if (!selected.length) return null;
    const value = text.slice(start, start + Math.max(0, length - 1));
    return value.trim() ? { value } : null;
  }

  function looksLikeFieldLabel(line) {
    return /^[A-Z][A-Za-z ]{2,40}:\s*/.test(line.trim());
  }

  function detectBankCodes(text) {
    const regex = /\bBIC[ \t]*(?::|is)[ \t]*([A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/gi;
    const contextualRegex = /\b(?:SEPA|transfer|banking|bank|account)[^\n.]{0,140}\b([A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/gi;
    const findings = [];
    let match;

    while ((match = regex.exec(text))) {
      const value = match[1];
      if (!looksLikeBic(value)) continue;
      const start = match.index + match[0].lastIndexOf(value);
      findings.push(makeFinding(
        DetectorType.BANK_CODE,
        value,
        start,
        start + value.length,
        0.9,
        "BIC label with SWIFT/BIC-like value",
        "[BIC removed]"
      ));
    }

    while ((match = contextualRegex.exec(text))) {
      const value = match[1];
      if (!looksLikeBic(value)) continue;
      const start = match.index + match[0].lastIndexOf(value);
      findings.push(makeFinding(
        DetectorType.BANK_CODE,
        value,
        start,
        start + value.length,
        0.72,
        "BIC-like value near bank/SEPA/transfer context",
        "[BIC removed]"
      ));
    }

    return findings;
  }

  function looksLikeBic(value) {
    return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(value);
  }

  function detectCardSecurityFields(text) {
    const findings = [];
    collectLabeledValueFindings(
      text,
      /\bCVV[ \t]*:[ \t]*(\d{3,4})\b/gi,
      DetectorType.CARD_SECURITY_CODE,
      0.95,
      "CVV label with 3-4 digit security code",
      "[CVV removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bExpiration[ \t]+date[ \t]*:[ \t]*(\d{1,2}\/\d{2,4})\b/gi,
      DetectorType.CARD_EXPIRATION,
      0.84,
      "Card expiration-date label",
      "[expiration date removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bvalid[ \t]+until[ \t]+(\d{1,2}\/\d{2,4})\b/gi,
      DetectorType.CARD_EXPIRATION,
      0.72,
      "Card-like valid-until expiration context",
      "[expiration date removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bexpires[ \t]+in[ \t]+((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[ \t]+\d{4})\b/gi,
      DetectorType.CARD_EXPIRATION,
      0.72,
      "Card-like expires-in month/year context",
      "[expiration date removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bthree[ \t]+digits[ \t]+(\d{3,4})[^\n.]{0,40}\bback[^\n.]{0,20}\bcard\b/gi,
      DetectorType.CARD_SECURITY_CODE,
      0.72,
      "Card back three-digit security-code context",
      "[CVV removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bthree[ \t]+security[ \t]+digits[^\n.]{0,40}\bback[^\n.]{0,40}\b(?:were|was|are|is)[ \t]+(\d{3,4})\b/gi,
      DetectorType.CARD_SECURITY_CODE,
      0.72,
      "Card back three security digits context",
      "[CVV removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bsmall[ \t]+three-digit[ \t]+number[ \t]+was[ \t]+(\d{3,4})\b/gi,
      DetectorType.CARD_SECURITY_CODE,
      0.68,
      "Small three-digit number in card/deposit context",
      "[CVV removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bruns[ \t]+out[ \t]+in[ \t]+(\d{1,2}\/\d{2,4})\b/gi,
      DetectorType.CARD_EXPIRATION,
      0.68,
      "Card-like runs-out expiration context",
      "[expiration date removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bwith[ \t]+(\d{3,4})[ \t]+written[^\n.]{0,60}\bsignature[ \t]+field\b/gi,
      DetectorType.CARD_SECURITY_CODE,
      0.64,
      "Card screenshot signature-field security-code context",
      "[CVV removed]",
      findings
    );
    return findings;
  }

  function detectGovernmentIds(text) {
    const findings = [];
    collectLabeledValueFindings(
      text,
      /\bPassport[ \t]+number[ \t]*:[ \t]*([A-Z0-9-]{5,20})\b/gi,
      DetectorType.GOVERNMENT_ID,
      0.9,
      "Passport number label",
      "[passport number removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bPassport[ \t]+number[ \t]+is[ \t]+([A-Z0-9-]{5,20})\b/gi,
      DetectorType.GOVERNMENT_ID,
      0.88,
      "Passport number natural-language label",
      "[passport number removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bfull[ \t]+document[ \t]+number[^\n.]{0,40}\bis[ \t]+([A-Z0-9-]{5,20})\b/gi,
      DetectorType.GOVERNMENT_ID,
      0.82,
      "Document number near identity/passport context",
      "[document number removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bcorrect[ \t]+document[ \t]+number[ \t]+is[ \t]+([A-Z0-9-]{5,20})\b/gi,
      DetectorType.GOVERNMENT_ID,
      0.86,
      "Correct document number context",
      "[document number removed]",
      findings
    );
    collectOcrDocumentCandidates(text, findings);
    collectLabeledValueFindings(
      text,
      /\b(?:passport|reisepass)[^\n.]{0,40}\b(?:ending|ends|endet(?:e)?(?:\s+auf)?)\s+(?:in\s+|auf\s+)?([A-Z0-9]{4,8})\b/gi,
      DetectorType.PARTIAL_IDENTIFIER,
      0.62,
      "Partial passport/document ending context",
      "[partial document ID removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bNational[ \t]+ID[ \t]+number[ \t]*:[ \t]*([A-Z0-9-]{5,30})\b/gi,
      DetectorType.GOVERNMENT_ID,
      0.9,
      "National ID number label",
      "[national ID removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bTax[ \t]+ID[ \t]*:[ \t]*([A-Z0-9][A-Z0-9 -]{5,30}[A-Z0-9])\b/gi,
      DetectorType.GOVERNMENT_ID,
      0.9,
      "Tax ID label",
      "[tax ID removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\btax[ \t]+number\b[^\n.]{0,80}\bis[ \t]+([A-Z0-9][A-Z0-9 -]{5,30}[A-Z0-9])\b/gi,
      DetectorType.GOVERNMENT_ID,
      0.88,
      "Tax number natural-language label",
      "[tax ID removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\btax[ \t]+document[^\n.]{0,80}\bnumber[ \t]+([A-Z0-9][A-Z0-9 -]{5,30}[A-Z0-9])\b/gi,
      DetectorType.GOVERNMENT_ID,
      0.82,
      "Tax document number context",
      "[tax ID removed]",
      findings
    );
    return findings;
  }

  function collectOcrDocumentCandidates(text, findings) {
    const regex = /\b(?:looks[ \t]+like|looked[ \t]+like|maybe)[ \t]+[“"]?([A-Z0-9]{7,20})[”"]?/gi;
    let match;

    while ((match = regex.exec(text))) {
      const value = match[1];
      if (!/[A-Z]/.test(value) || !/\d/.test(value)) continue;
      const start = match.index + match[0].lastIndexOf(value);
      findings.push(makeFinding(
        DetectorType.GOVERNMENT_ID,
        value,
        start,
        start + value.length,
        0.68,
        "OCR-like document number candidate",
        "[document number removed]"
      ));
    }
  }

  function detectHealthIdentifiers(text) {
    const findings = [];
    collectLabeledValueFindings(
      text,
      /\b(?:Versicherungsnr\.?|insurance[ \t]+number)[ \t]*:[ \t]*([A-Z0-9-]{6,30})\b/gi,
      DetectorType.HEALTH_ID,
      0.92,
      "Insurance/health identifier label",
      "[insurance number removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bTermin[ \t]*:[ \t]*([^\n]+)/gi,
      DetectorType.HEALTH_ID,
      0.78,
      "Medical appointment line",
      "[medical appointment removed]",
      findings
    );
    return findings;
  }

  function detectAccessSecrets(text) {
    const findings = [];
    collectLabeledValueFindings(
      text,
      /\b(?:Temporary[ \t]+)?password[ \t]*:[ \t]*([^\s\n]{6,})/gi,
      DetectorType.ACCESS_SECRET,
      0.95,
      "Password label with secret value",
      "[password removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bpassword[^\n.]{0,40}:\s*([^\s\n]{6,})/gi,
      DetectorType.ACCESS_SECRET,
      0.9,
      "Password natural-language context with secret value",
      "[password removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bpassword[^\n.]{0,40}\b(?:was|is)[ \t]+([^\s\n.,;]{6,})/gi,
      DetectorType.ACCESS_SECRET,
      0.9,
      "Password natural-language context with secret value",
      "[password removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bVPN[ \t]+username[ \t]*:[ \t]*([A-Z0-9._%+-]{3,})/gi,
      DetectorType.ACCESS_SECRET,
      0.86,
      "VPN username label",
      "[VPN username removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bVPN[^\n.]{0,60}\busername[ \t]+([A-Z0-9._%+-]{3,})/gi,
      DetectorType.ACCESS_SECRET,
      0.78,
      "VPN username natural-language context",
      "[VPN username removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\b(?:login|portal|account|training portal)[^\n.]{0,80}\busername[ \t]+is[ \t]+([A-Z0-9._%+-]{3,})/gi,
      DetectorType.ACCESS_SECRET,
      0.78,
      "Username near login/portal context",
      "[username removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\b(?:temporary[ \t]+)?portal[ \t]+login[ \t]+was[ \t]+([A-Z0-9._%+-]{3,})/gi,
      DetectorType.ACCESS_SECRET,
      0.82,
      "Portal login context",
      "[username removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bmy[ \t]+username[ \t]+is[ \t]+([A-Z0-9._%+-]{3,})/gi,
      DetectorType.ACCESS_SECRET,
      0.72,
      "Self-reported username context",
      "[username removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bonly[ \t]+([A-Z0-9._%+-]{3,})[ \t]+worked[ \t]+with[ \t]+the[ \t]+temporary[ \t]+password\b/gi,
      DetectorType.ACCESS_SECRET,
      0.72,
      "Working username near temporary password context",
      "[username removed]",
      findings
    );
    collectTriedUsernames(text, findings);
    collectLabeledValueFindings(
      text,
      /\b(?:temporary[ \t]+)?access[ \t]+code[^\n.]{0,80}\b(?:was|is|:)[ \t]+([^\s\n.,;]{6,})/gi,
      DetectorType.ACCESS_SECRET,
      0.9,
      "Access code context with secret value",
      "[access code removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\btemporary[ \t]+password[ \t]+([^\s\n.,;]{6,})/gi,
      DetectorType.ACCESS_SECRET,
      0.86,
      "Temporary password context",
      "[password removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bchanged[ \t]+it[ \t]+to[ \t]+([^\s\n.,;]{6,})/gi,
      DetectorType.ACCESS_SECRET,
      0.72,
      "Changed password/access code context",
      "[password removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\btoken=([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){1,})/g,
      DetectorType.ACCESS_SECRET,
      0.96,
      "URL token parameter",
      "[token removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bold[ \t]+one,\s*([^\s\n.,;]{6,})[^\n.]{0,40}\b(?:work|log[ \t]+in)\b/gi,
      DetectorType.ACCESS_SECRET,
      0.62,
      "Previous access secret context",
      "[access code removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bAPI[ \t]+key[ \t]*:[ \t]*([A-Z0-9._-]{12,})/gi,
      DetectorType.ACCESS_SECRET,
      0.96,
      "API key label with token-like value",
      "[API key removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bDatabase[ \t]+connection[ \t]+string[ \t]*:[ \t]*([a-z][a-z0-9+.-]*:\/\/[^\s\n]+)/gi,
      DetectorType.ACCESS_SECRET,
      0.995,
      "Database connection string label with URL-like secret",
      "[database connection removed]",
      findings
    );
    return findings;
  }

  function collectTriedUsernames(text, findings) {
    const regex = /\bI[ \t]+tried[ \t]+([A-Z0-9._%+-]{3,})[ \t]+and[ \t]+([A-Z0-9._%+-]{3,})\b/gi;
    let match;

    while ((match = regex.exec(text))) {
      for (const value of [match[1], match[2]]) {
        const start = match.index + match[0].indexOf(value);
        findings.push(makeFinding(
          DetectorType.ACCESS_SECRET,
          value,
          start,
          start + value.length,
          0.68,
          "Tried username in login problem context",
          "[username removed]"
        ));
      }
    }
  }

  function detectPartialSensitiveValues(text) {
    const findings = [];
    collectLabeledValueFindings(
      text,
      /\b(?:number|card|account|one)[^\n.]{0,40}\bending[ \t]+(?:with|in)?[ \t]*([A-Z0-9]{4,8})\b/gi,
      DetectorType.PARTIAL_IDENTIFIER,
      0.56,
      "Partial sensitive value ending context",
      "[partial ID removed]",
      findings
    );
    collectLabeledValueFindings(
      text,
      /\bamount[ \t]+(\d+(?:[.,]\d{2})?[ \t]*(?:EUR|USD|GBP))\b/gi,
      DetectorType.PARTIAL_IDENTIFIER,
      0.56,
      "Payment amount context",
      "[amount removed]",
      findings
    );
    return findings;
  }

  function detectSalaryFields(text) {
    const currency = String.raw`(?:EUR|USD|GBP|CHF|\u20ac|\$|£)`;
    const separator = String.raw`[ \t\u00a0\u202f]`;
    const number = String.raw`(?:\d{1,3}(?:(?:[.,]|${separator})\d{3})+(?:[.,]\d{2})?|\d{4,7}(?:[.,]\d{2})?)`;
    const smallNumber = String.raw`(?:${number}|\d{1,3}(?:[.,]\d{2})?)`;
    const money = String.raw`(?:${currency}${separator}*${smallNumber}|${smallNumber}${separator}*(?:${currency}|gross|net|brutto|netto))`;
    const salaryValue = String.raw`${money}(?:${separator}*(?:-|to|\u2013)${separator}*${money})?`;
    const salaryContext = String.raw`(?:salary|compensation|base${separator}+salary|gross${separator}+salary|net${separator}+salary|annual${separator}+salary|monthly${separator}+salary|yearly${separator}+salary|pay${separator}+package|gehalt|bruttogehalt|nettogehalt|jahresgehalt|monatsgehalt)`;
    const regex = new RegExp(String.raw`\b${salaryContext}\b[^\n.]{0,80}?(${salaryValue})`, "giu");
    const findings = [];
    let match;

    while ((match = regex.exec(text))) {
      const value = match[1];
      const start = match.index + match[0].lastIndexOf(value);
      findings.push(makeFinding(
        DetectorType.SALARY,
        value,
        start,
        start + value.length,
        0.84,
        "Salary/compensation context with amount",
        "[salary removed]"
      ));
    }

    const adjacentCompensationRegex = new RegExp(
      String.raw`\b(?:expected${separator}+)?(?:net${separator}+amount|yearly${separator}+bonus|annual${separator}+bonus|hourly${separator}+(?:freelance${separator}+)?rate|freelance${separator}+rate)\b[^\n.]{0,50}?(${salaryValue})`,
      "giu"
    );

    while ((match = adjacentCompensationRegex.exec(text))) {
      const value = match[1];
      const start = match.index + match[0].lastIndexOf(value);
      findings.push(makeFinding(
        DetectorType.SALARY,
        value,
        start,
        start + value.length,
        0.78,
        "Compensation-adjacent amount context",
        "[salary removed]"
      ));
    }

    return findings;
  }

  function collectLabeledValueFindings(text, regex, type, confidence, reason, replacement, findings) {
    let match;

    while ((match = regex.exec(text))) {
      const value = match[1];
      const start = match.index + match[0].lastIndexOf(value);
      findings.push(makeFinding(
        type,
        value,
        start,
        start + value.length,
        confidence,
        reason,
        replacement
      ));
    }
  }

  function looksLikeDateOrTime(value) {
    return /\b\d{4}[-./]\d{1,2}[-./]\d{1,2}\b/.test(value) ||
      /\b\d{1,2}[-./]\d{1,2}[-./]\d{2,4}\b/.test(value) ||
      /\b\d{1,2}:\d{2}(?::\d{2})?\b/.test(value);
  }

  function scan(text) {
    if (!text || typeof text !== "string") return [];
    return assignPersonAliases(dedupeFindings([
      ...detectEmails(text),
      ...detectIbans(text),
      ...detectCreditCards(text),
      ...detectPhones(text),
      ...detectBusinessIds(text),
      ...detectDatesOfBirth(text),
      ...detectPersonNames(text),
      ...detectAddresses(text),
      ...detectNaturalAddresses(text),
      ...detectBankCodes(text),
      ...detectCardSecurityFields(text),
      ...detectGovernmentIds(text),
      ...detectHealthIdentifiers(text),
      ...detectAccessSecrets(text),
      ...detectSalaryFields(text),
      ...detectPartialSensitiveValues(text)
    ]));
  }

  function assignPersonAliases(findings) {
    const aliasGroups = [];

    return findings.map((finding) => {
      if (finding.type !== DetectorType.PERSON_NAME || finding.suggested_replacement !== "[Candidate A]") {
        return finding;
      }

      const tokens = personAliasTokens(finding.value);
      const existingGroup = aliasGroups.find((group) => shouldSharePersonAlias(group.tokens, tokens));
      const group = existingGroup || { tokens, label: candidateAliasLabel(aliasGroups.length) };

      if (!existingGroup) {
        aliasGroups.push(group);
      } else {
        group.tokens = mergeUniqueTokens(group.tokens, tokens);
      }

      return {
        ...finding,
        suggested_replacement: group.label
      };
    });
  }

  function personAliasTokens(value) {
    return String(value)
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .split(/[^\p{L}]+/u)
      .filter(Boolean)
      .map((token) => token.toLowerCase());
  }

  function shouldSharePersonAlias(existingTokens, nextTokens) {
    if (!existingTokens.length || !nextTokens.length) return false;
    if (arraysEqual(existingTokens, nextTokens)) return true;

    const existingFirst = existingTokens[0];
    const nextFirst = nextTokens[0];
    const existingLast = existingTokens[existingTokens.length - 1];
    const nextLast = nextTokens[nextTokens.length - 1];

    if (existingTokens.length > 1 && nextTokens.length > 1 && existingFirst === nextFirst && existingLast === nextLast) {
      return true;
    }

    if (nextTokens.length === 1 && existingTokens.includes(nextTokens[0])) {
      return true;
    }

    if (existingTokens.length === 1 && nextTokens.includes(existingTokens[0])) {
      return true;
    }

    return false;
  }

  function arraysEqual(left, right) {
    return left.length === right.length && left.every((value, index) => value === right[index]);
  }

  function mergeUniqueTokens(left, right) {
    return [...new Set([...left, ...right])];
  }

  function candidateAliasLabel(index) {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    if (index < alphabet.length) return `[Candidate ${alphabet[index]}]`;
    return `[Candidate ${index + 1}]`;
  }

  function applyReplacements(text, findings) {
    const selected = [...findings].sort((a, b) => b.start_index - a.start_index);
    let nextText = text;

    for (const finding of selected) {
      nextText = `${nextText.slice(0, finding.start_index)}${finding.suggested_replacement}${nextText.slice(finding.end_index)}`;
    }

    return nextText;
  }

  const api = {
    scan,
    applyReplacements,
    detectors: {
      detectEmails,
      detectPhones,
      detectIbans,
      detectCreditCards,
      detectBusinessIds,
      detectDatesOfBirth,
      detectPersonNames,
      detectAddresses,
      detectBankCodes,
      detectCardSecurityFields,
      detectGovernmentIds,
      detectHealthIdentifiers,
      detectAccessSecrets,
      detectSalaryFields,
      detectPartialSensitiveValues
    }
  };

  root.SDFScanner = api;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);

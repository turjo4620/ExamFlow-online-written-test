from io import BytesIO
from pathlib import Path
from typing import Union
import re
from typing import Dict, List

from pypdf import PdfReader

# Matches line-start question headers like:
# "Q1.", "Q.1)", "Question 1:", "1.", "1)", "প্রশ্ন ১.", "১."
_Q_HEADER_RE = re.compile(
    r"^(?:(?:Q(?:uestion)?\.?\s*|প্রশ্ন\s*)?(\d+|[০-৯]+)\s*[\.\)\:\-])\s*(.*)$",
    re.IGNORECASE,
)

# Matches marks hints like "[10 Marks]", "(5 marks)", "[10]", "(10 নম্বর)"
_MARKS_RE = re.compile(
    r"[\[\(]\s*(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?|নম্বর)?\s*[\]\)]",
    re.IGNORECASE,
)

_BENGALI_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


def extract_questions_from_pdf(pdf_source: Union[Path, bytes], exam_total_marks: float) -> List[Dict]:
    """
    Extract numbered questions from a text-based PDF question paper.
    Returns a list of dicts: {question_number, label, question_text, max_marks}.
    """
    reader = PdfReader(BytesIO(pdf_source) if isinstance(pdf_source, (bytes, bytearray)) else str(pdf_source))
    full_lines: List[str] = []
    for page in reader.pages:
        text = page.extract_text() or ""
        for line in text.splitlines():
            cleaned = line.strip()
            if cleaned:
                full_lines.append(cleaned)

    parsed: List[Dict] = []
    current = None

    for line in full_lines:
        m = _Q_HEADER_RE.match(line)
        if m:
            raw_num = m.group(1).translate(_BENGALI_DIGITS)
            q_num = int(raw_num)
            # Ignore stray page numbers or unrealistic jumps unless sequential-ish
            if 1 <= q_num <= 100 and (not parsed or q_num != parsed[-1]["question_number"]):
                if current:
                    parsed.append(current)
                rest = m.group(2).strip()
                marks_val = None
                mm = _MARKS_RE.search(rest)
                if mm:
                    marks_val = float(mm.group(1))
                    rest = _MARKS_RE.sub("", rest).strip()

                label = rest[:110] if rest else f"Question {q_num}"
                current = {
                    "question_number": q_num,
                    "label": label,
                    "body_lines": [rest] if rest else [],
                    "detected_marks": marks_val,
                }
                continue

        if current:
            mm = _MARKS_RE.search(line)
            if mm and current["detected_marks"] is None:
                current["detected_marks"] = float(mm.group(1))
            current["body_lines"].append(line)

    if current:
        parsed.append(current)

    if not parsed:
        return []

    # Normalize numbering to 1..N sequentially and compute valid marks summing <= exam_total_marks
    n = len(parsed)
    detected_sum = sum(q["detected_marks"] or 0.0 for q in parsed)
    all_detected = all(q["detected_marks"] is not None and q["detected_marks"] > 0 for q in parsed)

    use_detected = all_detected and detected_sum <= exam_total_marks + 1e-6
    even_mark = round(exam_total_marks / n, 2)

    results: List[Dict] = []
    running_total = 0.0
    for idx, q in enumerate(parsed, start=1):
        if use_detected:
            m_val = q["detected_marks"]
        elif idx == n:
            m_val = max(0.5, round(exam_total_marks - running_total, 2))
        else:
            m_val = max(0.5, even_mark)
        running_total += m_val

        # First line is often the title/header, remaining lines are the prompt
        body = "\n".join(q["body_lines"]).strip()
        results.append(
            {
                "question_number": idx,
                "label": f"Question {idx}",
                "question_text": body or q["label"],
                "max_marks": m_val,
            }
        )

    return results

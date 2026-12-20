from typing import Tuple


def calculate_grade(percentage: float) -> str:
    """Standard configurable letter grading scale."""
    if percentage >= 90.0:
        return "A+"
    if percentage >= 80.0:
        return "A"
    if percentage >= 75.0:
        return "A-"
    if percentage >= 70.0:
        return "B+"
    if percentage >= 65.0:
        return "B"
    if percentage >= 60.0:
        return "B-"
    if percentage >= 55.0:
        return "C+"
    if percentage >= 50.0:
        return "C"
    if percentage >= 40.0:
        return "D"
    return "F"


def compute_score_summary(obtained: float, max_marks: float) -> Tuple[float, float, str]:
    """Return rounded (obtained, percentage, grade)."""
    obtained_r = round(float(obtained), 2)
    if max_marks <= 0:
        return obtained_r, 0.0, "F"
    pct = round((obtained_r / float(max_marks)) * 100.0, 2)
    pct = max(0.0, min(100.0, pct))
    return obtained_r, pct, calculate_grade(pct)

import io
from datetime import datetime, timedelta, timezone

from openpyxl import Workbook
from tests.conftest import auth_headers, make_pdf_bytes, make_png_bytes


def _login(client, email, password):
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return auth_headers(r.json()["access_token"])


def _register_student(client, email="stu1@test.com"):
    r = client.post(
        "/api/auth/register",
        json={
            "full_name": "Test Student",
            "email": email,
            "password": "StudentPassword123!",
            "student_id_number": "2026-001",
            "department": "Science",
            "academic_year": "2026",
            "institution": "BUET",
            "section": "A",
            "phone": "01711223344",
        },
    )
    assert r.status_code == 201, r.text
    return auth_headers(r.json()["access_token"])


def test_solution_pdf_strict_lock_and_instant_unlock(test_env):
    client = test_env
    t_hdr = _login(client, "superadmin@test.com", "SuperAdmin123!")
    s_hdr = _register_student(client, "stu_sol@test.com")

    now = datetime.now(timezone.utc)
    exam_r = client.post(
        "/api/exams",
        headers=t_hdr,
        json={
            "title": "Physics Written + Solution Test",
            "subject": "Physics",
            "academic_year": "2026",
            "department": "Science",
            "total_marks": 20,
            "duration_minutes": 60,
            "start_time": (now - timedelta(minutes=10)).isoformat(),
            "end_time": (now + timedelta(hours=2)).isoformat(),
            "status": "published",
        },
    )
    assert exam_r.status_code == 201, exam_r.text
    exam_id = exam_r.json()["id"]

    pdf_bytes = make_pdf_bytes()
    up_sol = client.post(
        f"/api/exams/{exam_id}/solution-paper",
        headers=t_hdr,
        files={"file": ("solution.pdf", pdf_bytes, "application/pdf")},
    )
    assert up_sol.status_code == 200, up_sol.text

    # 1. Student cannot view solution before starting
    r_before = client.get(f"/api/exams/{exam_id}/solution-paper/file", headers=s_hdr)
    assert r_before.status_code == 403

    # 2. Student starts exam (in_progress) -> STILL locked
    sub_r = client.post(f"/api/exams/{exam_id}/submissions", headers=s_hdr)
    assert sub_r.status_code == 201
    sub_id = sub_r.json()["id"]
    r_during = client.get(f"/api/exams/{exam_id}/solution-paper/file", headers=s_hdr)
    assert r_during.status_code == 403

    # 3. Student uploads answer photo & finalizes submission -> INSTANTLY unlocked
    img_r = client.post(
        f"/api/submissions/{sub_id}/images",
        headers=s_hdr,
        files=[("files", ("p1.png", make_png_bytes(), "image/png"))],
    )
    assert img_r.status_code == 201, img_r.text
    fin_r = client.post(f"/api/submissions/{sub_id}/submit", headers=s_hdr)
    assert fin_r.status_code == 200, fin_r.text

    r_after = client.get(f"/api/exams/{exam_id}/solution-paper/file", headers=s_hdr)
    assert r_after.status_code == 200
    assert r_after.content == pdf_bytes

    # 4. Evaluation workspace includes student_phone for 1-click WhatsApp share
    ws = client.get(f"/api/submissions/{sub_id}/evaluation", headers=t_hdr)
    assert ws.status_code == 200
    assert ws.json()["student_phone"] == "01711223344"


def test_mcq_excel_import_negative_marking_and_instant_result(test_env):
    client = test_env
    t_hdr = _login(client, "superadmin@test.com", "SuperAdmin123!")
    s_hdr = _register_student(client, "stu_mcq@test.com")

    # Download template
    tpl = client.get("/api/mcq/template.xlsx", headers=t_hdr)
    assert tpl.status_code == 200
    assert "spreadsheetml" in tpl.headers["content-type"]

    # Create MCQ exam
    now = datetime.now(timezone.utc)
    exam_r = client.post(
        "/api/exams",
        headers=t_hdr,
        json={
            "title": "HSC Physics MCQ Quiz",
            "subject": "Physics",
            "academic_year": "2026",
            "department": "Science",
            "exam_type": "mcq",
            "default_negative_marks": 0.25,
            "total_marks": 3,
            "duration_minutes": 30,
            "start_time": (now - timedelta(minutes=5)).isoformat(),
            "end_time": (now + timedelta(hours=1)).isoformat(),
            "status": "published",
        },
    )
    assert exam_r.status_code == 201, exam_r.text
    exam_id = exam_r.json()["id"]

    # Build Excel workbook with 3 questions (including Bengali answer alias)
    wb = Workbook()
    ws = wb.active
    ws.append(["question", "option_a", "option_b", "option_c", "option_d", "correct_option", "marks", "negative_marks", "explanation"])
    ws.append(["SI unit of force?", "Joule", "Newton", "Watt", "Ohm", "B", 1, 0.25, "Newton (N)."])
    ws.append(["Speed of light $c$?", "3e8 m/s", "3e6 m/s", "3e5 m/s", "1e8 m/s", "ক", 1, "", "3x10^8 m/s."])
    ws.append([r"Value of $\pi$?", "2.14", "3.14", "4.14", "1.41", "B", 1, 0.25, "Approx 3.1416."])
    buf = io.BytesIO()
    wb.save(buf)

    imp = client.post(
        f"/api/exams/{exam_id}/mcq/import",
        headers=t_hdr,
        files={"file": ("physics_mcq.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert imp.status_code == 200, imp.text
    qs_teacher = imp.json()
    assert len(qs_teacher) == 3
    assert qs_teacher[1]["correct_option"] == "A"
    assert qs_teacher[1]["negative_marks"] == 0.25

    # Student fetches MCQ questions -> NO correct_option or explanation leaked
    qs_stu = client.get(f"/api/exams/{exam_id}/mcq/questions", headers=s_hdr)
    assert qs_stu.status_code == 200
    assert "correct_option" not in qs_stu.json()[0]
    assert "explanation" not in qs_stu.json()[0]

    # Student starts & submits: Q1 correct (+1), Q2 wrong (-0.25), Q3 skipped (0) -> 0.75 / 3
    sub_id = client.post(f"/api/exams/{exam_id}/submissions", headers=s_hdr).json()["id"]
    sub_res = client.post(
        f"/api/submissions/{sub_id}/mcq/submit",
        headers=s_hdr,
        json={
            "answers": [
                {"mcq_question_id": qs_teacher[0]["id"], "selected_option": "B"},
                {"mcq_question_id": qs_teacher[1]["id"], "selected_option": "D"},
                {"mcq_question_id": qs_teacher[2]["id"], "selected_option": None},
            ]
        },
    )
    assert sub_res.status_code == 200, sub_res.text
    data = sub_res.json()
    assert data["correct_count"] == 1
    assert data["wrong_count"] == 1
    assert data["unanswered_count"] == 1
    assert data["total_obtained_marks"] == 0.75
    assert data["total_max_marks"] == 3.0
    assert data["percentage"] == 25.0

    # Student sees published MCQ result in /api/student/results & gets notification
    res_list = client.get("/api/student/results", headers=s_hdr)
    assert res_list.status_code == 200
    assert any(r["exam_id"] == exam_id and r["exam_type"] == "mcq" for r in res_list.json())

    notifs = client.get("/api/notifications", headers=s_hdr)
    assert notifs.status_code == 200
    assert any("MCQ Result Ready" in n["title"] for n in notifs.json())



def test_practice_exam_unlimited_retakes_and_teacher_analytics(test_env):
    client = test_env
    t_hdr = _login(client, "superadmin@test.com", "SuperAdmin123!")
    s_hdr = _register_student(client, "stu_prac@test.com")

    now = datetime.now(timezone.utc)
    exam_id = client.post(
        "/api/exams",
        headers=t_hdr,
        json={
            "title": "Practice Test MCQ",
            "subject": "Chemistry",
            "academic_year": "2026",
            "department": "Science",
            "exam_type": "mcq",
            "default_negative_marks": 0.25,
            "total_marks": 2,
            "duration_minutes": 20,
            "start_time": (now - timedelta(minutes=5)).isoformat(),
            "end_time": (now + timedelta(hours=1)).isoformat(),
            "status": "published",
        },
    ).json()["id"]

    wb = Workbook()
    ws = wb.active
    ws.append(["question", "option_a", "option_b", "option_c", "option_d", "correct_option", "marks", "negative_marks", "explanation"])
    ws.append(["H2O molar mass?", "16", "18", "20", "22", "B", 1, 0.25, "2*1 + 16 = 18."])
    ws.append(["pH of pure water at 25C?", "5", "6", "7", "8", "C", 1, 0.25, "Neutral pH is 7."])
    buf = io.BytesIO()
    wb.save(buf)

    qs = client.post(
        f"/api/exams/{exam_id}/mcq/import",
        headers=t_hdr,
        files={"file": ("chem.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    ).json()

    # Practice is locked BEFORE official final submission
    r_locked = client.get(f"/api/student/practice/exams/{exam_id}/mcq/questions", headers=s_hdr)
    assert r_locked.status_code == 403

    # Official submission: 1 right, 1 wrong -> 0.75 / 2
    sub_id = client.post(f"/api/exams/{exam_id}/submissions", headers=s_hdr).json()["id"]
    off = client.post(
        f"/api/submissions/{sub_id}/mcq/submit",
        headers=s_hdr,
        json={"answers": [
            {"mcq_question_id": qs[0]["id"], "selected_option": "B"},
            {"mcq_question_id": qs[1]["id"], "selected_option": "A"},
        ]},
    )
    assert off.status_code == 200
    assert off.json()["total_obtained_marks"] == 0.75

    # Exam now appears automatically in Practice Exams!
    p_exams = client.get("/api/student/practice/exams", headers=s_hdr).json()
    assert len(p_exams) == 1
    assert p_exams[0]["exam_id"] == exam_id
    assert p_exams[0]["official_obtained_marks"] == 0.75

    # Practice Attempt #1: 1 right, 1 skipped -> 1.0 / 2
    p1 = client.post(
        f"/api/student/practice/exams/{exam_id}/mcq/submit",
        headers=s_hdr,
        json={"answers": [
            {"mcq_question_id": qs[0]["id"], "selected_option": "B"},
            {"mcq_question_id": qs[1]["id"], "selected_option": None},
        ]},
    )
    assert p1.status_code == 200
    assert p1.json()["attempt_number"] == 1
    assert p1.json()["total_obtained_marks"] == 1.0

    # Practice Attempt #2: 2 right -> 2.0 / 2
    p2 = client.post(
        f"/api/student/practice/exams/{exam_id}/mcq/submit",
        headers=s_hdr,
        json={"answers": [
            {"mcq_question_id": qs[0]["id"], "selected_option": "B"},
            {"mcq_question_id": qs[1]["id"], "selected_option": "C"},
        ]},
    )
    assert p2.status_code == 200
    assert p2.json()["attempt_number"] == 2
    assert p2.json()["total_obtained_marks"] == 2.0

    # Official score MUST remain unchanged at 0.75!
    official_list = client.get("/api/student/results", headers=s_hdr).json()
    assert official_list[0]["total_obtained_marks"] == 0.75

    # Teacher Practice Analytics Dashboard sees 2 attempts, best=2.0, latest=2.0, avg=1.5
    analytics = client.get(f"/api/teacher/practice/analytics?exam_id={exam_id}", headers=t_hdr)
    assert analytics.status_code == 200
    a_data = analytics.json()
    assert a_data["total_practice_attempts"] == 2
    assert a_data["unique_students_practicing"] == 1
    summary = a_data["summaries"][0]
    assert summary["attempt_count"] == 2
    assert summary["official_marks"] == 0.75
    assert summary["best_marks"] == 2.0
    assert summary["average_marks"] == 1.5

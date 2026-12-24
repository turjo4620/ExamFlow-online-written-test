from datetime import datetime, timedelta, timezone

from tests.conftest import auth_headers, make_pdf_bytes, make_png_bytes


def _login(client, email: str, password: str) -> str:
    res = client.post("/api/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


def _register_student(client, email: str, student_id: str, name: str = "Alice Student") -> str:
    res = client.post(
        "/api/auth/register",
        json={
            "full_name": name,
            "student_id_number": student_id,
            "email": email,
            "password": "StudentPass123!",
            "department": "CSE",
            "institution": "ExamFlow Tech",
            "academic_year": "2026",
            "section": "A",
        },
    )
    assert res.status_code == 201, res.text
    return res.json()["access_token"]


def test_full_20_step_end_to_end_workflow(test_env):
    """
    Validates the complete 20-step acceptance workflow:
    Admin creates teacher -> Teacher logs in -> creates exam -> uploads question paper -> publishes ->
    Student logs in -> views exam & question paper -> starts exam -> uploads multiple answer images ->
    previews & reorders -> submits -> Teacher views submission -> opens evaluation workspace ->
    annotates -> awards question-wise marks -> auto total calculation -> writes feedback -> publishes ->
    Student views marks, comments, and evaluated annotated answer sheets.
    """
    client = test_env

    # 1. Admin logs in & creates teacher
    admin_token = _login(client, "superadmin@test.com", "SuperAdmin123!")
    r = client.post(
        "/api/admin/users",
        headers=auth_headers(admin_token),
        json={
            "full_name": "Prof. Alan Turing",
            "email": "turing@test.com",
            "password": "TeacherPass123!",
            "role": "teacher",
            "designation": "Professor",
            "department": "CSE",
            "assigned_subjects": "Algorithms, Automata",
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["role"] == "teacher"

    # 2. Teacher logs in
    teacher_token = _login(client, "turing@test.com", "TeacherPass123!")

    # 3. Teacher creates draft examination with 4 questions totaling 30 marks
    now = datetime.now(timezone.utc)
    r = client.post(
        "/api/exams",
        headers=auth_headers(teacher_token),
        json={
            "title": "Algorithms Final Written Exam",
            "subject": "Algorithms",
            "description": "Written proof-based exam",
            "academic_year": "2026",
            "department": "CSE",
            "section": "A",
            "total_marks": 30,
            "duration_minutes": 90,
            "start_time": (now - timedelta(minutes=10)).isoformat(),
            "end_time": (now + timedelta(hours=2)).isoformat(),
            "instructions": "Write clearly in ink and upload all pages.",
            "status": "draft",
            "questions": [
                {"question_number": 1, "label": "Question 1", "max_marks": 10},
                {"question_number": 2, "label": "Question 2", "max_marks": 5},
                {"question_number": 3, "label": "Question 3", "max_marks": 10},
                {"question_number": 4, "label": "Question 4", "max_marks": 5},
            ],
        },
    )
    assert r.status_code == 201, r.text
    exam = r.json()
    exam_id = exam["id"]
    questions = exam["questions"]
    assert len(questions) == 4

    # 4. Teacher uploads PDF question paper
    r = client.post(
        f"/api/exams/{exam_id}/question-paper",
        headers=auth_headers(teacher_token),
        files={"file": ("algorithms_final.pdf", make_pdf_bytes(), "application/pdf")},
    )
    assert r.status_code == 201, r.text
    assert r.json()["content_type"] == "application/pdf"

    # 5. Teacher publishes the examination
    r = client.patch(
        f"/api/exams/{exam_id}",
        headers=auth_headers(teacher_token),
        json={"status": "published"},
    )
    assert r.status_code == 200
    assert r.json()["status"] == "published"

    # 6. Student registers & logs in
    student_token = _register_student(client, "alice@test.com", "STU-001", "Alice Rahman")

    # 7. Student sees available examination
    r = client.get("/api/exams", headers=auth_headers(student_token))
    assert r.status_code == 200
    assert any(e["id"] == exam_id for e in r.json())

    # 8. Student opens question paper file securely
    r = client.get(f"/api/exams/{exam_id}/question-paper/file", headers=auth_headers(student_token))
    assert r.status_code == 200
    assert r.content.startswith(b"%PDF")

    # 9-10. Student starts exam and uploads multiple handwritten answer-sheet images
    r = client.post(f"/api/exams/{exam_id}/submissions", headers=auth_headers(student_token))
    assert r.status_code == 201, r.text
    submission_id = r.json()["id"]

    r = client.post(
        f"/api/submissions/{submission_id}/images",
        headers=auth_headers(student_token),
        files=[
            ("files", ("sheet_a.png", make_png_bytes(600, 800), "image/png")),
            ("files", ("sheet_b.png", make_png_bytes(600, 800), "image/png")),
        ],
    )
    assert r.status_code == 201, r.text
    uploaded_imgs = r.json()
    assert len(uploaded_imgs) == 2
    img1_id, img2_id = uploaded_imgs[0]["id"], uploaded_imgs[1]["id"]

    # 11. Student reorders images (swap page 2 before page 1)
    r = client.put(
        f"/api/submissions/{submission_id}/images/reorder",
        headers=auth_headers(student_token),
        json={"image_ids": [img2_id, img1_id]},
    )
    assert r.status_code == 200
    reordered = r.json()
    assert reordered[0]["id"] == img2_id and reordered[0]["page_number"] == 1
    assert reordered[1]["id"] == img1_id and reordered[1]["page_number"] == 2

    # 12. Student finalizes submission
    r = client.post(f"/api/submissions/{submission_id}/submit", headers=auth_headers(student_token))
    assert r.status_code == 200
    assert r.json()["status"] == "submitted"

    # Duplicate submission must be rejected
    r_dup = client.post(f"/api/exams/{exam_id}/submissions", headers=auth_headers(student_token))
    assert r_dup.status_code == 409

    # 13. Teacher sees submission in dashboard queue
    r = client.get("/api/teacher/submissions", headers=auth_headers(teacher_token))
    assert r.status_code == 200
    assert any(s["id"] == submission_id for s in r.json())

    # 14. Teacher opens digital evaluation workspace
    r = client.get(f"/api/submissions/{submission_id}/evaluation", headers=auth_headers(teacher_token))
    assert r.status_code == 200
    assert len(r.json()["images"]) == 2

    # 15. Teacher saves persistent Canvas annotations
    canvas_payload = {
        "version": 1,
        "objects": [
            {"type": "pen", "color": "#dc2626", "size": 3, "points": [[0.1, 0.2], [0.3, 0.4]]},
            {"type": "check", "color": "#16a34a", "x": 0.8, "y": 0.25, "size": 4},
        ],
    }
    r = client.put(
        f"/api/submissions/{submission_id}/annotations",
        headers=auth_headers(teacher_token),
        json={"answer_image_id": img2_id, "canvas_data": canvas_payload},
    )
    assert r.status_code == 200
    assert len(r.json()["canvas_data"]["objects"]) == 2

    # 16-18. Teacher awards marks question by question + feedback (8+4+7+5 = 24/30 = 80%)
    r = client.put(
        f"/api/submissions/{submission_id}/evaluation",
        headers=auth_headers(teacher_token),
        json={
            "question_marks": [
                {"exam_question_id": questions[0]["id"], "awarded_marks": 8, "comment": "Good proof"},
                {"exam_question_id": questions[1]["id"], "awarded_marks": 4, "comment": "Minor step skipped"},
                {"exam_question_id": questions[2]["id"], "awarded_marks": 7, "comment": "Correct recurrence"},
                {"exam_question_id": questions[3]["id"], "awarded_marks": 5, "comment": "Full marks"},
            ],
            "overall_comments": "Well-structured answers overall.",
            "strengths": "Clear logical steps.",
            "areas_for_improvement": "Double-check base cases.",
            "suggestions": "Keep practicing dynamic programming.",
            "private_notes": "Internal moderator note — must not leak to student",
            "show_annotated_sheets": True,
            "mark_as_evaluated": True,
        },
    )
    assert r.status_code == 200, r.text
    eval_data = r.json()
    assert eval_data["total_obtained_marks"] == 24.0
    assert eval_data["percentage"] == 80.0
    assert eval_data["grade"] == "A"
    assert eval_data["is_published"] is False

    # Student MUST NOT see unpublished results yet
    r_unpub = client.get("/api/student/results", headers=auth_headers(student_token))
    assert r_unpub.status_code == 200
    assert len(r_unpub.json()) == 0

    # 19. Teacher publishes result
    r = client.post(
        f"/api/submissions/{submission_id}/publish-result",
        headers=auth_headers(teacher_token),
        json={"show_annotated_sheets": True},
    )
    assert r.status_code == 200
    assert r.json()["is_published"] is True

    # 20. Student sees published result, marks, comments, and annotations (without private_notes)
    r = client.get("/api/student/results", headers=auth_headers(student_token))
    assert r.status_code == 200
    res_list = r.json()
    assert len(res_list) == 1
    result_id = res_list[0]["result_id"]

    r = client.get(f"/api/student/results/{result_id}", headers=auth_headers(student_token))
    assert r.status_code == 200
    detail = r.json()
    assert detail["total_obtained_marks"] == 24.0
    assert detail["total_max_marks"] == 30.0
    assert detail["percentage"] == 80.0
    assert detail["overall_comments"] == "Well-structured answers overall."
    assert "private_notes" not in detail
    assert len(detail["question_evaluations"]) == 4
    assert len(detail["images"]) == 2
    assert len(detail["annotations"]) == 1


def test_rbac_security_and_ownership_restrictions(test_env):
    """Verify students cannot access admin/teacher endpoints or another student's answer sheets."""
    client = test_env
    admin_token = _login(client, "superadmin@test.com", "SuperAdmin123!")
    s1_token = _register_student(client, "s1@test.com", "S-101", "Student One")
    s2_token = _register_student(client, "s2@test.com", "S-102", "Student Two")

    # Student blocked from admin & teacher endpoints
    assert client.get("/api/admin/dashboard", headers=auth_headers(s1_token)).status_code == 403
    assert client.get("/api/teacher/submissions", headers=auth_headers(s1_token)).status_code == 403

    # Create active exam as admin
    now = datetime.now(timezone.utc)
    exam_id = client.post(
        "/api/exams",
        headers=auth_headers(admin_token),
        json={
            "title": "Security Test Exam",
            "subject": "Security",
            "academic_year": "2026",
            "department": "CSE",
            "total_marks": 20,
            "duration_minutes": 60,
            "start_time": (now - timedelta(minutes=5)).isoformat(),
            "end_time": (now + timedelta(hours=1)).isoformat(),
            "status": "published",
        },
    ).json()["id"]

    sub_id = client.post(f"/api/exams/{exam_id}/submissions", headers=auth_headers(s1_token)).json()["id"]
    img_id = client.post(
        f"/api/submissions/{sub_id}/images",
        headers=auth_headers(s1_token),
        files=[("files", ("p1.png", make_png_bytes(), "image/png"))],
    ).json()[0]["id"]

    # Student 2 MUST NOT access Student 1's submission or private answer image
    assert client.get(f"/api/submissions/{sub_id}", headers=auth_headers(s2_token)).status_code == 403
    assert (
        client.get(f"/api/submissions/{sub_id}/images/{img_id}/file", headers=auth_headers(s2_token)).status_code
        == 403
    )
    # Unauthenticated request MUST fail
    assert client.get(f"/api/submissions/{sub_id}/images/{img_id}/file").status_code == 401


def test_invalid_image_rejection_deadline_and_mark_bounds(test_env):
    """Verify invalid image rejection, deadline enforcement, and awarded mark validation."""
    client = test_env
    admin_token = _login(client, "superadmin@test.com", "SuperAdmin123!")
    student_token = _register_student(client, "s3@test.com", "S-103", "Student Three")
    now = datetime.now(timezone.utc)

    # Expired exam deadline enforcement
    expired_exam_id = client.post(
        "/api/exams",
        headers=auth_headers(admin_token),
        json={
            "title": "Expired Exam",
            "subject": "Math",
            "academic_year": "2026",
            "department": "CSE",
            "total_marks": 10,
            "duration_minutes": 30,
            "start_time": (now - timedelta(hours=3)).isoformat(),
            "end_time": (now - timedelta(hours=1)).isoformat(),
            "status": "published",
        },
    ).json()["id"]

    r_exp = client.post(f"/api/exams/{expired_exam_id}/submissions", headers=auth_headers(student_token))
    assert r_exp.status_code == 400
    assert "deadline" in r_exp.json()["detail"].lower()

    # Active exam for invalid file + mark bounds check
    exam = client.post(
        "/api/exams",
        headers=auth_headers(admin_token),
        json={
            "title": "Validation Exam",
            "subject": "Physics",
            "academic_year": "2026",
            "department": "CSE",
            "total_marks": 10,
            "duration_minutes": 60,
            "start_time": (now - timedelta(minutes=5)).isoformat(),
            "end_time": (now + timedelta(hours=1)).isoformat(),
            "status": "published",
            "questions": [{"question_number": 1, "label": "Q1", "max_marks": 10}],
        },
    ).json()
    sub_id = client.post(f"/api/exams/{exam['id']}/submissions", headers=auth_headers(student_token)).json()["id"]

    # Invalid file extension
    r_bad_ext = client.post(
        f"/api/submissions/{sub_id}/images",
        headers=auth_headers(student_token),
        files=[("files", ("malware.exe", b"MZ\x90\x00", "application/octet-stream"))],
    )
    assert r_bad_ext.status_code == 400

    # Fake PNG bytes
    r_bad_img = client.post(
        f"/api/submissions/{sub_id}/images",
        headers=auth_headers(student_token),
        files=[("files", ("fake.png", b"not-a-real-image", "image/png"))],
    )
    assert r_bad_img.status_code == 400

    # Upload valid image, submit, and try exceeding max marks during evaluation
    client.post(
        f"/api/submissions/{sub_id}/images",
        headers=auth_headers(student_token),
        files=[("files", ("valid.png", make_png_bytes(), "image/png"))],
    )
    client.post(f"/api/submissions/{sub_id}/submit", headers=auth_headers(student_token))

    q1_id = exam["questions"][0]["id"]
    r_over = client.put(
        f"/api/submissions/{sub_id}/evaluation",
        headers=auth_headers(admin_token),
        json={"question_marks": [{"exam_question_id": q1_id, "awarded_marks": 15}]},
    )
    assert r_over.status_code == 400


def test_logout_revokes_token_and_password_reset_flow(test_env):
    """Verify JWT revocation on logout and full forgot/reset password workflow."""
    client = test_env
    token = _register_student(client, "resetme@test.com", "S-200", "Reset User")

    # Logout revokes JWT
    assert client.post("/api/auth/logout", headers=auth_headers(token)).status_code == 200
    assert client.get("/api/auth/me", headers=auth_headers(token)).status_code == 401

    # Forgot password -> verify token is NOT leaked in API response -> read token from DB -> reset password
    r_forgot = client.post("/api/auth/forgot-password", json={"email": "resetme@test.com"})
    assert r_forgot.status_code == 200
    assert "dev_reset_token" not in r_forgot.json()
    from app.main import app as fastapi_app
    from app.database.session import get_db
    from app.models.models import PasswordResetToken
    db_gen = fastapi_app.dependency_overrides[get_db]()
    db = next(db_gen)
    try:
        reset_token = db.query(PasswordResetToken).order_by(PasswordResetToken.id.desc()).first().token
    finally:
        try:
            next(db_gen)
        except StopIteration:
            pass

    r_reset = client.post(
        "/api/auth/reset-password",
        json={"token": reset_token, "new_password": "BrandNewPassword123!"},
    )
    assert r_reset.status_code == 200

    new_token = _login(client, "resetme@test.com", "BrandNewPassword123!")
    assert client.get("/api/auth/me", headers=auth_headers(new_token)).status_code == 200

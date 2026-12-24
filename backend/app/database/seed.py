import os
"""
Development seed script for ExamFlow.
Creates:
- 1 Super Admin
- 2 Teachers
- 5 Students
- 2 Sample Examinations (with real generated PDF/PNG question papers)
- Sample handwritten-style answer sheet images, annotations, and an evaluated + published result.

Run from backend/:
    python -m app.database.seed
"""
from datetime import timedelta
from pathlib import Path
import uuid

from PIL import Image, ImageDraw
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas as pdf_canvas

from app.core.config import settings
from app.core.security import hash_password
from app.database.session import Base, SessionLocal, engine
from app.models.models import (
    ActivityLog,
    Annotation,
    AnswerImage,
    Exam,
    ExamQuestion,
    ExamStatus,
    Notification,
    NotificationType,
    QuestionEvaluation,
    QuestionPaper,
    Result,
    StudentProfile,
    Submission,
    SubmissionStatus,
    TeacherProfile,
    User,
    UserRole,
)
from app.services.grading_service import compute_score_summary
from app.utils.helpers import utc_now


def _generate_sample_pdf(dest_path: Path, title: str, subject: str, questions: list) -> int:
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    c = pdf_canvas.Canvas(str(dest_path), pagesize=A4)
    w, h = A4
    c.setFont("Helvetica-Bold", 18)
    c.drawString(50, h - 60, "ExamFlow University — Written Examination")
    c.setFont("Helvetica-Bold", 14)
    c.drawString(50, h - 90, f"{title} ({subject})")
    c.setFont("Helvetica", 10)
    c.drawString(50, h - 115, "Instructions: Solve all questions clearly on ruled A4 paper using blue or black ink.")
    c.drawString(50, h - 130, "Number each page at the top-right corner and upload clear photographs before the deadline.")
    c.line(50, h - 142, w - 50, h - 142)

    y = h - 180
    for q_num, label, max_m, prompt_text in questions:
        c.setFont("Helvetica-Bold", 12)
        c.drawString(50, y, f"Q{q_num}. {label}  [{max_m:g} Marks]")
        y -= 22
        c.setFont("Helvetica", 11)
        c.drawString(68, y, prompt_text)
        y -= 45

    c.showPage()
    c.save()
    return dest_path.stat().st_size


def _generate_handwritten_demo_page(dest_path: Path, header: str, lines: list) -> tuple[int, int, int]:
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    w, h = 1200, 1600
    img = Image.new("RGB", (w, h), color=(252, 250, 244))
    draw = ImageDraw.Draw(img)

    # Notebook margin and ruled lines
    draw.line([(120, 0), (120, h)], fill=(235, 165, 165), width=3)
    for y in range(140, h - 80, 52):
        draw.line([(0, y), (w, y)], fill=(205, 222, 240), width=2)

    draw.text((145, 65), header, fill=(28, 45, 95))
    y = 152
    for line in lines:
        draw.text((145, y), line, fill=(24, 38, 86))
        y += 52

    img.save(dest_path, format="JPEG", quality=88)
    return dest_path.stat().st_size, w, h


def seed_database() -> None:
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        # Never seed hardcoded demo accounts in production unless explicitly requested.
        allow_demo = os.getenv("ALLOW_DEMO_SEED", "").strip().lower() in {"1", "true", "yes"}
        if settings.is_production and not allow_demo:
            boot_email = os.getenv("BOOTSTRAP_ADMIN_EMAIL", "").strip().lower()
            boot_pass = os.getenv("BOOTSTRAP_ADMIN_PASSWORD", "").strip()
            boot_name = os.getenv("BOOTSTRAP_ADMIN_NAME", "ExamFlow Administrator").strip()
            if boot_email and boot_pass and len(boot_pass) >= 12:
                if not db.query(User).filter(User.email == boot_email).first():
                    db.add(
                        User(
                            full_name=boot_name,
                            email=boot_email,
                            password_hash=hash_password(boot_pass),
                            role=UserRole.SUPER_ADMIN,
                            is_active=True,
                        )
                    )
                    db.commit()
                    print(f"Bootstrapped production administrator: {boot_email}")
            print("Production environment detected: skipping hardcoded demo seed accounts.")
            return

        if db.query(User).filter(User.email == "admin@examflow.demo").first():
            print("Demo data already seeded. Skipping.")
            return

        now = utc_now()

        # 1. Super Admin
        admin = User(
            full_name="Dr. Elena Vance",
            email="admin@examflow.demo",
            password_hash=hash_password("AdminDemo123!"),
            role=UserRole.SUPER_ADMIN,
            is_active=True,
        )
        db.add(admin)

        # 2. Two Teachers
        teacher1 = User(
            full_name="Prof. Arif Rahman",
            email="teacher1@examflow.demo",
            password_hash=hash_password("TeacherDemo123!"),
            role=UserRole.TEACHER,
            is_active=True,
        )
        teacher2 = User(
            full_name="Dr. Sarah Lin",
            email="teacher2@examflow.demo",
            password_hash=hash_password("TeacherDemo123!"),
            role=UserRole.TEACHER,
            is_active=True,
        )
        db.add_all([teacher1, teacher2])
        db.flush()

        db.add_all(
            [
                TeacherProfile(
                    user_id=teacher1.id,
                    designation="Associate Professor",
                    department="Computer Science & Engineering",
                    assigned_subjects="Data Structures, Algorithms, Discrete Mathematics",
                ),
                TeacherProfile(
                    user_id=teacher2.id,
                    designation="Assistant Professor",
                    department="Mathematics",
                    assigned_subjects="Linear Algebra, Calculus II, Probability",
                ),
            ]
        )

        # 3. Five Students
        student_specs = [
            ("Amina Chowdhury", "student1@examflow.demo", "CSE-2026-001", "CSE", "A"),
            ("Rafiul Islam", "student2@examflow.demo", "CSE-2026-002", "CSE", "A"),
            ("Nadia Karim", "student3@examflow.demo", "CSE-2026-003", "CSE", "A"),
            ("Tanvir Ahmed", "student4@examflow.demo", "CSE-2026-004", "CSE", "B"),
            ("Maya Sen", "student5@examflow.demo", "CSE-2026-005", "CSE", "B"),
        ]
        students = []
        for name, email, sid, dept, sec in student_specs:
            u = User(
                full_name=name,
                email=email,
                password_hash=hash_password("StudentDemo123!"),
                role=UserRole.STUDENT,
                is_active=True,
            )
            db.add(u)
            db.flush()
            db.add(
                StudentProfile(
                    user_id=u.id,
                    student_id_number=sid,
                    phone="+880-1700-000000",
                    department=dept,
                    institution="ExamFlow Demo Institute",
                    academic_year="2026",
                    section=sec,
                )
            )
            students.append(u)

        # 4. Two Sample Examinations
        exam1 = Exam(
            teacher_id=teacher1.id,
            title="Midterm Written Examination: Data Structures & Algorithms",
            subject="Data Structures & Algorithms",
            description="Covers asymptotic complexity, balanced trees, graph traversal, and dynamic programming.",
            academic_year="2026",
            department="CSE",
            section="A",
            total_marks=30.0,
            duration_minutes=90,
            start_time=now - timedelta(hours=2),
            end_time=now + timedelta(days=7),
            instructions="Write neatly on A4 paper. Show all intermediate steps and recurrence derivations. Upload clear vertical photographs.",
            status=ExamStatus.PUBLISHED,
        )
        exam2 = Exam(
            teacher_id=teacher2.id,
            title="Quiz 2: Linear Algebra & Eigenvalues",
            subject="Linear Algebra",
            description="Matrix diagonalization, orthogonality, and Gram-Schmidt process.",
            academic_year="2026",
            department="CSE",
            section="A",
            total_marks=20.0,
            duration_minutes=60,
            start_time=now + timedelta(days=2),
            end_time=now + timedelta(days=9),
            instructions="No calculators allowed. Show row-reduction steps clearly.",
            status=ExamStatus.PUBLISHED,
        )
        db.add_all([exam1, exam2])
        db.flush()

        # Questions for Exam 1 (total 30)
        e1_q_specs = [
            (1, "Question 1: Recurrence & Master Theorem", 10.0, "Solve T(n) = 2T(n/2) + n log n using recursion tree."),
            (2, "Question 2: AVL Tree Rotations", 5.0, "Insert keys 10, 20, 30, 15, 25 into an empty AVL tree."),
            (3, "Question 3: Dijkstra's Shortest Path", 10.0, "Trace Dijkstra's algorithm and prove correctness for non-negative weights."),
            (4, "Question 4: Dynamic Programming (0/1 Knapsack)", 5.0, "Write the DP recurrence and analyze time & space complexity."),
        ]
        e1_questions = []
        for q_num, label, max_m, prompt_text in e1_q_specs:
            q = ExamQuestion(exam_id=exam1.id, question_number=q_num, label=label, question_text=prompt_text, max_marks=max_m)
            db.add(q)
            e1_questions.append(q)

        # Questions for Exam 2 (total 20)
        e2_q_specs = [
            (1, "Question 1: Characteristic Polynomial", 10.0, "Find all eigenvalues and eigenvectors of A = [[4, 1], [2, 3]]."),
            (2, "Question 2: Gram-Schmidt Orthonormalization", 10.0, "Orthonormalize the basis {(1,1,0), (1,0,1)} in R^3."),
        ]
        for q_num, label, max_m, prompt_text in e2_q_specs:
            db.add(ExamQuestion(exam_id=exam2.id, question_number=q_num, label=label, question_text=prompt_text, max_marks=max_m))
        db.flush()

        # Generate real sample PDF question papers
        qp1_name = f"qp_{exam1.id}_{uuid.uuid4().hex}.pdf"
        qp1_rel = f"question_papers/{qp1_name}"
        qp1_size = _generate_sample_pdf(
            settings.upload_path / qp1_rel, exam1.title, exam1.subject, e1_q_specs
        )
        db.add(
            QuestionPaper(
                exam_id=exam1.id,
                original_filename="DSA_Midterm_Question_Paper.pdf",
                stored_filename=qp1_name,
                file_path=qp1_rel,
                content_type="application/pdf",
                file_size_bytes=qp1_size,
            )
        )

        qp2_name = f"qp_{exam2.id}_{uuid.uuid4().hex}.pdf"
        qp2_rel = f"question_papers/{qp2_name}"
        qp2_size = _generate_sample_pdf(
            settings.upload_path / qp2_rel, exam2.title, exam2.subject, e2_q_specs
        )
        db.add(
            QuestionPaper(
                exam_id=exam2.id,
                original_filename="Linear_Algebra_Quiz2.pdf",
                stored_filename=qp2_name,
                file_path=qp2_rel,
                content_type="application/pdf",
                file_size_bytes=qp2_size,
            )
        )

        # 5. Sample Evaluated & Published Submission for Student 1 on Exam 1
        sub1 = Submission(
            exam_id=exam1.id,
            student_id=students[0].id,
            status=SubmissionStatus.PUBLISHED,
            started_at=now - timedelta(hours=1, minutes=45),
            submitted_at=now - timedelta(hours=1),
        )
        db.add(sub1)
        db.flush()

        p1_stored = f"sub_{sub1.id}_{uuid.uuid4().hex}.jpg"
        p1_rel = f"answer_sheets/submission_{sub1.id}/{p1_stored}"
        p1_size, p1_w, p1_h = _generate_handwritten_demo_page(
            settings.upload_path / p1_rel,
            "Page 1 — Amina Chowdhury (CSE-2026-001) — DSA Midterm",
            [
                "Q1. T(n) = 2T(n/2) + n log n",
                "    Recursion tree depth = log2(n).",
                "    Work at level i: 2^i * (n / 2^i) * log(n / 2^i) = n (log n - i).",
                "    Summing from i = 0 to log n - 1 gives Theta(n log^2 n).",
                "",
                "Q2. AVL Tree Insertions: 10, 20, 30 -> Left rotation at 10.",
                "    Root becomes 20 with left=10, right=30. Insert 15, 25 balanced.",
            ],
        )
        img1 = AnswerImage(
            submission_id=sub1.id,
            exam_question_id=e1_questions[0].id,
            page_number=1,
            original_filename="page_1_q1_q2.jpg",
            stored_filename=p1_stored,
            file_path=p1_rel,
            content_type="image/jpeg",
            file_size_bytes=p1_size,
            width=p1_w,
            height=p1_h,
        )

        p2_stored = f"sub_{sub1.id}_{uuid.uuid4().hex}.jpg"
        p2_rel = f"answer_sheets/submission_{sub1.id}/{p2_stored}"
        p2_size, p2_w, p2_h = _generate_handwritten_demo_page(
            settings.upload_path / p2_rel,
            "Page 2 — Amina Chowdhury (CSE-2026-001) — DSA Midterm",
            [
                "Q3. Dijkstra's Algorithm uses a min-priority queue.",
                "    Loop invariant: when vertex u is extracted, d[u] = delta(s, u).",
                "    Non-negative weights ensure no later path can shorten d[u].",
                "",
                "Q4. 0/1 Knapsack DP:",
                "    dp[i][w] = max(dp[i-1][w], val[i] + dp[i-1][w - wt[i]])",
                "    Time Complexity: O(n * W), Space optimized to O(W).",
            ],
        )
        img2 = AnswerImage(
            submission_id=sub1.id,
            exam_question_id=e1_questions[2].id,
            page_number=2,
            original_filename="page_2_q3_q4.jpg",
            stored_filename=p2_stored,
            file_path=p2_rel,
            content_type="image/jpeg",
            file_size_bytes=p2_size,
            width=p2_w,
            height=p2_h,
        )
        db.add_all([img1, img2])
        db.flush()

        # Question-wise evaluations (8 + 4 + 7 + 5 = 24 / 30 = 80% = Grade A)
        eval_scores = [
            (e1_questions[0], 8.0, "Excellent recursion tree derivation; minor algebra typo on final line."),
            (e1_questions[1], 4.0, "Correct rotations; show balance factors explicitly."),
            (e1_questions[2], 7.0, "Solid invariant proof; relax-step trace could be more detailed."),
            (e1_questions[3], 5.0, "Perfect DP recurrence and O(W) space optimization!"),
        ]
        for q_obj, marks, comment in eval_scores:
            db.add(
                QuestionEvaluation(
                    submission_id=sub1.id,
                    exam_question_id=q_obj.id,
                    awarded_marks=marks,
                    comment=comment,
                    evaluated_by_id=teacher1.id,
                )
            )

        # Sample non-destructive Canvas annotation on page 1
        db.add(
            Annotation(
                submission_id=sub1.id,
                answer_image_id=img1.id,
                canvas_data={
                    "version": 1,
                    "objects": [
                        {"type": "check", "x": 0.78, "y": 0.22, "color": "#16a34a", "size": 4},
                        {"type": "text", "x": 0.62, "y": 0.26, "text": "Great derivation! +8/10", "color": "#dc2626", "size": 3},
                    ],
                },
                updated_by_id=teacher1.id,
            )
        )

        total_obt, pct, grade = compute_score_summary(24.0, 30.0)
        res1 = Result(
            submission_id=sub1.id,
            evaluated_by_id=teacher1.id,
            total_obtained_marks=total_obt,
            total_max_marks=30.0,
            percentage=pct,
            grade=grade,
            overall_comments="Strong conceptual grasp of algorithms and clean mathematical presentation.",
            strengths="Clear DP formulation and accurate asymptotic reasoning.",
            areas_for_improvement="Annotate AVL balance factors at each intermediate tree step.",
            suggestions="Practice writing formal edge-case checks in graph proofs.",
            show_annotated_sheets=True,
            is_published=True,
            published_at=now - timedelta(minutes=20),
        )
        db.add(res1)

        # 6. Pending submission for Student 2 on Exam 1 (ready for teacher evaluation demo)
        sub2 = Submission(
            exam_id=exam1.id,
            student_id=students[1].id,
            status=SubmissionStatus.SUBMITTED,
            started_at=now - timedelta(minutes=95),
            submitted_at=now - timedelta(minutes=30),
        )
        db.add(sub2)
        db.flush()

        s2_stored = f"sub_{sub2.id}_{uuid.uuid4().hex}.jpg"
        s2_rel = f"answer_sheets/submission_{sub2.id}/{s2_stored}"
        s2_size, s2_w, s2_h = _generate_handwritten_demo_page(
            settings.upload_path / s2_rel,
            "Page 1 — Rafiul Islam (CSE-2026-002) — DSA Midterm",
            [
                "Q1. T(n) = 2T(n/2) + n log n => Theta(n log^2 n).",
                "Q2. AVL tree balanced after RR rotation.",
                "Q3. Dijkstra greedy choice property holds for w(u,v) >= 0.",
                "Q4. 0/1 Knapsack DP table size n x W.",
            ],
        )
        db.add(
            AnswerImage(
                submission_id=sub2.id,
                page_number=1,
                original_filename="rafiul_page1.jpg",
                stored_filename=s2_stored,
                file_path=s2_rel,
                content_type="image/jpeg",
                file_size_bytes=s2_size,
                width=s2_w,
                height=s2_h,
            )
        )

        # Sample notifications & activity log
        db.add_all(
            [
                Notification(
                    user_id=students[0].id,
                    type=NotificationType.RESULT_PUBLISHED,
                    title=f"Result Published: {exam1.title}",
                    message="You scored 24 / 30 (80%, Grade A).",
                    link="/pages/student-results.html",
                ),
                Notification(
                    user_id=students[1].id,
                    type=NotificationType.SUBMISSION_SUCCESS,
                    title=f"Answer Sheet Submitted: {exam1.title}",
                    message="Your answer sheet was submitted and is awaiting teacher evaluation.",
                    link="/pages/student-dashboard.html",
                ),
                ActivityLog(
                    user_id=admin.id,
                    action="seed_initialized",
                    entity_type="system",
                    details="Initialized ExamFlow development seed data.",
                ),
            ]
        )

        db.commit()
        print("ExamFlow demo data seeded successfully!")
        print("  Super Admin : admin@examflow.demo / AdminDemo123!")
        print("  Teacher 1   : teacher1@examflow.demo / TeacherDemo123!")
        print("  Teacher 2   : teacher2@examflow.demo / TeacherDemo123!")
        print("  Students 1-5: student1@examflow.demo .. student5@examflow.demo / StudentDemo123!")
    finally:
        db.close()


if __name__ == "__main__":
    seed_database()

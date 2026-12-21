"""Add MCQ exam system (questions, responses, negative marking) and Solution PDF storage

Revision ID: 0004_mcq_and_solution_pdf
Revises: 0003_db_file_storage
Create Date: 2026-12-21
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0004_mcq_and_solution_pdf"
down_revision: Union[str, None] = "0003_db_file_storage"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("exams") as batch_op:
        batch_op.add_column(
            sa.Column("exam_type", sa.String(20), nullable=False, server_default="written")
        )
        batch_op.add_column(
            sa.Column("default_negative_marks", sa.Float(), nullable=False, server_default="0")
        )

    op.create_table(
        "solution_papers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "exam_id",
            sa.Integer(),
            sa.ForeignKey("exams.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("original_filename", sa.String(255), nullable=False),
        sa.Column("stored_filename", sa.String(255), nullable=False, unique=True),
        sa.Column("file_path", sa.String(512), nullable=False),
        sa.Column("content_type", sa.String(100), nullable=False),
        sa.Column("file_size_bytes", sa.Integer(), nullable=False),
        sa.Column("file_data", sa.LargeBinary(), nullable=True),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "mcq_questions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "exam_id",
            sa.Integer(),
            sa.ForeignKey("exams.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("question_number", sa.Integer(), nullable=False),
        sa.Column("question_text", sa.Text(), nullable=False),
        sa.Column("option_a", sa.Text(), nullable=False),
        sa.Column("option_b", sa.Text(), nullable=False),
        sa.Column("option_c", sa.Text(), nullable=False),
        sa.Column("option_d", sa.Text(), nullable=False),
        sa.Column("correct_option", sa.String(1), nullable=False),
        sa.Column("marks", sa.Float(), nullable=False, server_default="1"),
        sa.Column("negative_marks", sa.Float(), nullable=False, server_default="0"),
        sa.Column("explanation", sa.Text(), nullable=True),
        sa.UniqueConstraint("exam_id", "question_number", name="uq_mcq_exam_qnum"),
    )
    op.create_index("ix_mcq_questions_exam_id", "mcq_questions", ["exam_id"])

    op.create_table(
        "mcq_responses",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "submission_id",
            sa.Integer(),
            sa.ForeignKey("submissions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "mcq_question_id",
            sa.Integer(),
            sa.ForeignKey("mcq_questions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("selected_option", sa.String(1), nullable=True),
        sa.Column("is_correct", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("marks_awarded", sa.Float(), nullable=False, server_default="0"),
        sa.UniqueConstraint("submission_id", "mcq_question_id", name="uq_mcq_resp_sub_q"),
    )
    op.create_index("ix_mcq_responses_submission_id", "mcq_responses", ["submission_id"])


def downgrade() -> None:
    op.drop_index("ix_mcq_responses_submission_id", table_name="mcq_responses")
    op.drop_table("mcq_responses")
    op.drop_index("ix_mcq_questions_exam_id", table_name="mcq_questions")
    op.drop_table("mcq_questions")
    op.drop_table("solution_papers")
    with op.batch_alter_table("exams") as batch_op:
        batch_op.drop_column("default_negative_marks")
        batch_op.drop_column("exam_type")

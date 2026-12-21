"""Add practice_attempts table for unlimited post-submission practice exams

Revision ID: 0005_practice_attempts
Revises: 0004_mcq_and_solution_pdf
Create Date: 2026-12-21
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0005_practice_attempts"
down_revision: Union[str, None] = "0004_mcq_and_solution_pdf"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "practice_attempts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "exam_id",
            sa.Integer(),
            sa.ForeignKey("exams.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "student_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("attempt_number", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("exam_type", sa.String(20), nullable=False, server_default="mcq"),
        sa.Column("total_questions", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("correct_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("wrong_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("unanswered_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_obtained_marks", sa.Float(), nullable=False, server_default="0"),
        sa.Column("total_max_marks", sa.Float(), nullable=False, server_default="0"),
        sa.Column("percentage", sa.Float(), nullable=False, server_default="0"),
        sa.Column("grade", sa.String(16), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_practice_attempts_exam_id", "practice_attempts", ["exam_id"])
    op.create_index("ix_practice_attempts_student_id", "practice_attempts", ["student_id"])
    op.create_index(
        "ix_practice_attempts_student_exam",
        "practice_attempts",
        ["student_id", "exam_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_practice_attempts_student_exam", table_name="practice_attempts")
    op.drop_index("ix_practice_attempts_student_id", table_name="practice_attempts")
    op.drop_index("ix_practice_attempts_exam_id", table_name="practice_attempts")
    op.drop_table("practice_attempts")

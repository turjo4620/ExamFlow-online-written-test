"""Add question_text to exam_questions and exam_question_id to answer_images

Revision ID: 0002_question_wise_answers
Revises: 0001_initial_schema
Create Date: 2026-12-20 17:15:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0002_question_wise_answers"
down_revision: Union[str, None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("exam_questions", sa.Column("question_text", sa.Text(), nullable=True))
    with op.batch_alter_table("answer_images") as batch_op:
        batch_op.add_column(sa.Column("exam_question_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_answer_images_exam_question_id",
            "exam_questions",
            ["exam_question_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch_op.create_index("ix_answer_images_exam_question_id", ["exam_question_id"])


def downgrade() -> None:
    with op.batch_alter_table("answer_images") as batch_op:
        batch_op.drop_index("ix_answer_images_exam_question_id")
        batch_op.drop_constraint("fk_answer_images_exam_question_id", type_="foreignkey")
        batch_op.drop_column("exam_question_id")
    op.drop_column("exam_questions", "question_text")

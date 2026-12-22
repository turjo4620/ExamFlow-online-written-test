"""Add model_answer and marking_rubric columns to exam_questions for teacher evaluation

Revision ID: 0006_question_rubric
Revises: 0005_practice_attempts
Create Date: 2026-12-23
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0006_question_rubric"
down_revision: Union[str, None] = "0005_practice_attempts"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("exam_questions", sa.Column("model_answer", sa.Text(), nullable=True))
    op.add_column("exam_questions", sa.Column("marking_rubric", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("exam_questions", "marking_rubric")
    op.drop_column("exam_questions", "model_answer")

"""Store uploaded question papers and answer images in database for persistent cloud hosting

Revision ID: 0003_db_file_storage
Revises: 0002_question_wise_answers
Create Date: 2026-12-20 19:27:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0003_db_file_storage"
down_revision: Union[str, None] = "0002_question_wise_answers"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("question_papers", sa.Column("file_data", sa.LargeBinary(), nullable=True))
    op.add_column("answer_images", sa.Column("file_data", sa.LargeBinary(), nullable=True))


def downgrade() -> None:
    op.drop_column("answer_images", "file_data")
    op.drop_column("question_papers", "file_data")

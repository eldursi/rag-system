"""Config fail-fast tests for attachment extraction (slice-cleanup Commit 5) — mirrors
gitlab_export's config discipline: a missing REQUIRED env var raises a clear RuntimeError instead
of a bare KeyError; genuinely optional vars (BDA_PROJECT_ARN, MAX_ATTACHMENTS_PER_RUN) fall back
to their documented default."""
from __future__ import annotations

import unittest

from attachment_extract.config import Config

_FULL_ENV = {
    "S3_BUCKET": "bucket",
    "KNOWLEDGE_BASE_ID": "kb-1",
    "DATA_SOURCE_ID": "ds-1",
    "BDA_PROFILE_ARN": "arn:aws:bedrock:eu-west-1:1:data-automation-profile/x",
}


class TestAttachmentConfigRequired(unittest.TestCase):
    def test_full_env_loads(self):
        cfg = Config.from_env(_FULL_ENV)
        self.assertEqual(cfg.s3_bucket, "bucket")
        self.assertEqual(cfg.knowledge_base_id, "kb-1")
        self.assertEqual(cfg.data_source_id, "ds-1")
        self.assertEqual(cfg.bda_profile_arn, _FULL_ENV["BDA_PROFILE_ARN"])

    def test_missing_s3_bucket_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["S3_BUCKET"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: S3_BUCKET"):
            Config.from_env(env)

    def test_missing_knowledge_base_id_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["KNOWLEDGE_BASE_ID"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: KNOWLEDGE_BASE_ID"):
            Config.from_env(env)

    def test_missing_data_source_id_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["DATA_SOURCE_ID"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: DATA_SOURCE_ID"):
            Config.from_env(env)

    def test_missing_bda_profile_arn_fails_fast(self):
        env = dict(_FULL_ENV)
        del env["BDA_PROFILE_ARN"]
        with self.assertRaisesRegex(RuntimeError, "missing required env var: BDA_PROFILE_ARN"):
            Config.from_env(env)


class TestAttachmentConfigOptional(unittest.TestCase):
    def test_bda_project_arn_defaults_to_none(self):
        self.assertIsNone(Config.from_env(_FULL_ENV).bda_project_arn)

    def test_bda_project_arn_is_overridable(self):
        env = dict(_FULL_ENV, BDA_PROJECT_ARN="arn:aws:bedrock:eu-west-1:1:data-automation-project/y")
        self.assertEqual(Config.from_env(env).bda_project_arn, env["BDA_PROJECT_ARN"])

    def test_max_attachments_per_run_defaults_to_20(self):
        self.assertEqual(Config.from_env(_FULL_ENV).max_attachments_per_run, 20)

    def test_max_attachments_per_run_is_overridable(self):
        env = dict(_FULL_ENV, MAX_ATTACHMENTS_PER_RUN="5")
        self.assertEqual(Config.from_env(env).max_attachments_per_run, 5)

    def test_region_defaults_to_eu_west_1(self):
        self.assertEqual(Config.from_env(_FULL_ENV).region, "eu-west-1")


if __name__ == "__main__":
    unittest.main()

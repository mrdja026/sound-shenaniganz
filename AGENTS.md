# Project

Explore using Ultimate Vocal Remover to separate songs into stems and build a timeline-based interface for combining and playing those stems. The reference video `m2-res_720p.mp4` illustrates the intended interface. Available stem types depend on the selected models.

The target development machine has an NVIDIA RTX 4080 Super with 16 GB of VRAM, 64 GB of RAM, and a 14th-generation Intel processor. Account for this when evaluating separation models and resource requirements.

Do not use Docker for this project. Set up and run development and processing tools directly on the host.

## Agent skills

Project-local engineering skills are in `.agents/skills/`.

### Issue tracker

Issues are tracked in GitHub Issues. See `docs/agents/issue-tracker.md`.

### Domain docs

This project uses a single-context layout. See `docs/agents/domain.md`.

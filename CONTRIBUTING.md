# Contributing to PrintNomad

Thanks for helping! This guide covers the workflow and the rules that keep the project easy to work on.

## Setup

```sh
python -m venv .venv
.venv/bin/pip install -e core pytest ruff pillow
(cd orca-plugin/ui && npm ci)          # plugin panel: Tailwind build and DOM tests
.venv/bin/ruff check . && .venv/bin/pytest

cd extension && npm ci
PYTHON="$PWD/../.venv/bin/python" npm run catalog   # once: slicer profiles (needs Pillow)
npm run build && npm run typecheck && npm test
npm run test:e2e                       # real browser; see extension/README.md
```

To try the extension, load `extension/dist` from `chrome://extensions` (Developer mode → Load unpacked).

Everything must pass before you open a pull request. CI runs the same commands.

## Repository layout

- `extension/` — the Chrome extension, what users install. It runs `core/` in the browser with Pyodide.
- `core/` — conversion engine (`printnomad` package) and its [command line](core/README.md). **Standard library only**: it also runs inside OrcaSlicer's embedded Python.
- `orca-plugin/` — experimental [OrcaSlicer plugin](orca-plugin/README.md), not part of the beta; `tools/build.py` packages it as a wheel with a copy of `core/`.
- `tools/` — developer tools shared by components.
- `conftest.py` — shared test fixtures (synthetic 3MF projects and a fake profile tree).
- `docs/` — [how a project is converted](docs/features.md), [architecture](docs/architecture.md), [translating](docs/translating.md) and the [privacy policy](docs/privacy.md).

## Workflow

- `main` is always releasable. Work in short-lived branches named `<type>/<short-description>`: `feat/`, `fix/`, `docs/`, `chore/`, `refactor/`, `test/`.
- Open a pull request to `main`. Keep it focused on one change; include tests.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/) with the component as scope: `feat(core): …`, `fix(orca-plugin): …`, `docs: …`.
- Sign off every commit (`git commit -s`) to certify the [Developer Certificate of Origin](https://developercertificate.org/). We use the DCO instead of a CLA.
- Update [CHANGELOG.md](CHANGELOG.md) under *Unreleased* for user-visible changes.

## Code rules

- **No hard-coded printer or slicer knowledge in logic.** Printer/slicer specifics live in data (profile files, target definitions, quirk tables) with a comment explaining *why* (link the slicer source when the behaviour comes from it).
- **No user-facing text in code.** Add it to the `locales/en.json` catalog and use `t("area.key")`; see [docs/translating.md](docs/translating.md). Translations are welcome contributions!
- **Never change the user's data silently.** Every value the converter changes, keeps or drops goes to the report with a reason.
- **Verify, don't guess.** Slicer behaviour must be checked against its source code or by slicing with its CLI (`tools/validate_orca.py`). Note the evidence in the PR.
- **Tests with synthetic data only.** Build fixtures with the helpers in `conftest.py`. Never commit models from MakerWorld or other repositories: they belong to their designers.
- Small, readable modules; type hints; docstrings for anything non-obvious.
- Front-end code uses Tailwind CSS (v4) compiled at build time so only the classes in use are shipped. Write complete class names (no string concatenation such as `"text-" + color`) so the build can detect them; keep variants in one lookup object (see `orca-plugin/ui/src/panel.js`). Use the semantic colour tokens (`bg-surface`, `text-muted`, `border-line`, `bg-accent`…) defined in `panel.css`, which switch automatically in dark mode.

## Adding support for a printer or slicer

Open an issue first with the printer, nozzle sizes, slicer and version, and where its profiles live (installation folder and official repository). Include a small test project you created yourself.

## Reporting security issues

Do not open a public issue; see [SECURITY.md](SECURITY.md).

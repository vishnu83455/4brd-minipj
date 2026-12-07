# Aero-Engine Quality Assurance and Maintenance Assistance System

An offline-first academic prototype for organizing aero-engine component inspection evidence and supporting maintenance review.

> **Safety note:** This prototype does not certify airworthiness or replace approved maintenance procedures or qualified inspectors. Automated image comparisons are advisory and require human review.

## Overview

The project aims to provide a local workstation for technicians and certified inspectors to manage component inspection workflows. The initial demonstration focuses on aero-engine blade visual inspection using a webcam or uploaded images compared with a serviceable reference image.

The wider design includes import workflows for 3D inspection data and Eddy Current Testing (ECT) measurements. Imported or simulated data must be clearly labelled; they must not be presented as measurements from physical inspection equipment.

## Intended Features

- **Engine Explorer:** 2D engine schematic and interactive 3D component exploration.
- **Inspection Studio:** Select a component, capture an image, or upload inspection evidence.
- **Image Quality Checks:** Basic blur, brightness, and image-size checks with recapture guidance.
- **Visual Difference Explorer:** Compare an inspection image with a reference and display a difference map.
- **Inspection Coverage:** Track regions as `CLEAN`, `INDICATION`, `UNINSPECTED`, or `UNCAPTURED`.
- **Evidence Explorer:** Store inspection images, metadata, comments, and component history.
- **3D Data Import:** Local STL, PLY, or PCD sample-data workflows.
- **ECT Data Import:** Local CSV/JSON measurement import.
- **Inspector Review:** Record reviewer comments and dispositions.
- **Reports:** Generate reports from locally stored inspection evidence.
- **Audit Trail:** Maintain records of inspections, reviews, and changes.

These are intended capabilities, not a claim that every feature is already implemented. Only tested functionality should be described as complete.

## Planned Technology Stack

| Layer | Technology |
| --- | --- |
| Frontend | Next.js, TypeScript, Tailwind CSS |
| 3D visualization | Three.js / React Three Fiber |
| Backend | Python, FastAPI |
| Image processing | OpenCV, NumPy |
| 3D data processing | Open3D |
| Database | SQLite |
| Reports | Local PDF generation |

## Offline-First Design

The target deployment runs locally. Inspection records use SQLite, while images, models, imported measurements, and reports are stored in local directories. Normal application operation should not depend on cloud APIs or remote services. Required packages, models, and assets must be installed or copied to the workstation before air-gapped use.

## Proposed Data Layout

```text
project/
├── frontend/
├── backend/
├── database/
│   └── aeroqa.db
└── data/
    ├── uploads/
    ├── references/
    ├── models/
    ├── ect/
    └── reports/
```

The actual repository structure may differ.

## Getting Started

Setup and run commands will be documented once the current frontend and backend entry points and dependency files are confirmed. The intended local services are a FastAPI backend, a Next.js frontend, and a SQLite database with local evidence storage.

## Safety and Interpretation

- An image difference is a visible variation, not a confirmed defect or airworthiness finding.
- Poor-quality or incomplete images should be recaptured or marked insufficient.
- Uninspected or uncaptured regions must never be labelled clean.
- Imported or simulated ECT and 3D data must be identified as such.
- Final inspection decisions and sign-off remain with authorized personnel following applicable approved procedures.

## Development Roadmap

1. Inspect the existing repository and document its structure.
2. Establish the application shell and local database.
3. Implement engine and component exploration.
4. Implement blade image capture, upload, and reference comparison.
5. Add evidence storage, coverage tracking, and component history.
6. Add clearly labelled 3D and ECT import demonstrations.
7. Add inspector review, audit records, and PDF reporting.
8. Test the workflow with network access disabled.

## Project Status

This README describes the intended scope and architecture. Check the source code and tested workflows to determine the current implementation status.

## License

No license has been specified. Reuse and distribution remain subject to the repository owner's decision.

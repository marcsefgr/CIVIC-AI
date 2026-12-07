# CivicAI photo-only classifier

This is a separate, experimental image classifier. Gemini's existing triage flow remains unchanged. The classifier reads only the report photo, suggests a broad CivicAI category, and never sets a report's priority, status, or final values. The admin review screen shows the result as an independent advisory; uncertain predictions are explicitly withheld.

## Dataset

Training images come from two sources:

- The `Programmer-RD-AI/road-issues-detection-dataset` repository, DOI [10.57967/hf/6188](https://doi.org/10.57967/hf/6188). Its Hugging Face dataset card declares CC0-1.0 and credits Ranuga Disansa, Rivindu Ashinsa, Sanila Wijesekara, and Thuan Naheem.
- TACO (Trash Annotations in Context), using the 1,034 locally downloaded resized images. The dataset kit describes TACO as CC BY 4.0 and asks users to cite Proença and Simões (2020). The TACO images are assigned to Sanitation.

CivicAI maps the road-issues source folders as follows:

- Damaged roads and broken road signs → `Infrastructure`
- Littering and garbage → `Sanitation`

The source card describes a collection assembled from several upstream datasets. The model and project credit that collection, but the upstream sources may carry additional terms. Confirm the dataset and intended use with the instructor before relying on it in a paper or public release. The raw photos are kept under `ml/data/` and excluded from project packages; only the small model artifact is packaged.

## Dataset handoff from `train-model`

The sibling `C:\laragon\www\train-model` workspace stages the raw datasets and documentation. It is not the trainer. The three road-issue folders used here were copied byte-for-byte from `train-model/datasets/road-issues-detection-dataset/data/` into `ml/data/hf-civic/data/`; the TACO images are in `ml/data/taco/`. The `Pothole Issues` and `Illegal Parking Issues` folders exist but are not mapped by `SOURCE_TO_CATEGORY`.

The handoff stays manual and one-directional. `train-model/prepare_civicai.py` audits the staged archives, deduplicates, and writes an approved-image manifest; it does not train or touch this project. A retrain still requires copying the chosen images into `ml/data/` and an explicit authorization to replace the model artifact.

```powershell
# read-only audit + deterministic split plan; writes train-model/prepared/civicai-3class/manifest.csv
python C:\laragon\www\train-model\prepare_civicai.py --mode plan
```

## Dataset expansion audit (December 2026)

The staged data was inspected read-only (ZIP listings first, then full image validation). Verified counts:

| Source | Images | Labels | Verdict |
|---|---|---|---|
| `CIVIC ISSUES.v3i.multiclass.zip` | 43,582 (640×640) | 9-column multiclass CSV; 68 rows with no label, 338 multi-label | Usable for Infrastructure/Sanitation after excluding multi-label and unmapped rows. CC BY 4.0. |
| `datasets/road-issues-detection-dataset` | 9,658 | Folder-per-class (also `Vandalism`, `Mixed`) | Current source of `hf-civic`; 5,570 copied images. CC0-1.0 as declared. |
| TACO | 1,034 | Litter images only (no per-image class folder) | Sanitation. CC BY 4.0. |
| `civic-detection.v2i.folder.zip` | 247 files / 95 unique sources (3 augmentations each) | Garbage, Pothole, Water Leakage, Streetlight | Usable for Infrastructure/Sanitation after grouping augmentations. CC BY 4.0. |
| `datasets/Broken drainage systems.zip` | 5,516 unique close-ups | Folder names `No/Medium/High Leaf` | Not classification labels; excluded. Drainage stays inside Infrastructure rather than becoming a class. |
| `datasets/Damaged roads.zip` | 441 JPG (512×384) + 441 binary PNG masks | Segmentation masks, not class labels | Excluded by default: no source or license metadata. |
| `datasets/rdd2022/RDD2022-full.zip` | 15.2 MB, not a readable ZIP | — | Excluded (truncated download). |
| `archive.zip` | 786 MB object-detection collection (`traffic_lights`, `waste_container`, `animal`, `pothole`, `cracks`, `open_manhole`) | Detection, not classification | Not used. |

FloodNet is not present on disk, so `Flooding` has no verified dataset. The `Damaged roads.zip` photos are flood-like, but using them would invent a license and a label; the prep script only includes them behind an explicit `--include-flood-archive` flag.

The 2026-12 plan keeps the current two classes: 6,041 images (Infrastructure 2,514; Sanitation 3,527) after exact/near-duplicate removal and a per-source cap, split 80/10/10 by source-family group. Verified: 0 exact SHA-256 collisions across splits and 0 groups spanning splits. Excluded: 23,451 unmapped labels (e.g. fallen trees, graffiti, damaged electric poles), 338 multi-label rows, 68 unlabeled rows, 6,575 near-duplicates, 470 exact duplicates, and 17,578 images over the per-source cap.

## Training

Use Python 3.12, then install `requirements-train.txt` in a virtual environment and run:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-train.txt

# safe: write a candidate and leave the deployed artifact alone
.\.venv\Scripts\python.exe train_image_model.py --out C:\path\to\candidate.json

# explicit production replacement, only after authorization and evaluation
.\.venv\Scripts\python.exe train_image_model.py --allow-overwrite
```

The trainer refuses to overwrite an existing model unless `--allow-overwrite` is passed. The refusal prints the existing file's SHA-256. Writes go to a sibling temporary file and then `os.replace`, so an interrupted run cannot leave a truncated model, and `training_report.json` records `previous_model_sha256` when a file is replaced. Without `--out`, the destination is the production artifact.

The script uses the folders under `ml/data/hf-civic/data/` and `ml/data/taco/`, removes byte-identical duplicates, keeps source filename families together when creating a held-out split, and writes `training_report.json` plus the selected model path. The report contains the source names, class counts, split sizes, per-class metrics, confusion matrix, and score/coverage results. The artifact metadata also records the training script hash, source-folder map, dataset size, and split sizes so a future run can be traced. Both raw data folders are ignored by Git and are not copied into deployment builds.

The current run combines the road-issues dataset and TACO. After exact duplicate removal it contains 4,921 images: 2,470 Infrastructure and 2,451 Sanitation. The grouped holdout contains 1,040 images, with 89.0% accuracy and 89.3% balanced accuracy. At the 0.60 confidence and 0.15 margin cutoffs, the model returns a category for 991 images (95.3% coverage); 90.4% of those accepted predictions were correct. These are results for this dataset split, not a guarantee of accuracy on local barangay photos.

## Runtime and scope

The browser runs the exported HOG + logistic-regression classifier locally on the admin review page. No photo is sent to a new service for this classifier. The classifier covers only `Infrastructure` (damaged roads and broken road signs) and `Sanitation` (littering/garbage); potholes, `Public Safety`, `Environment`, `Public Spaces`, and `Other` are outside its training labels. Its score is experimental and may not reflect local barangay performance. Staff must inspect the report and make the final decision.

The model artifact is under `frontend/public/models/` so the normal Vite build copies it into `public/app/models/`. Training data and the local virtual environment are excluded by `.gitignore` and `tools/package_project.ps1`.

## Verification without retraining

Run the artifact shape and softmax check from this directory:

```powershell
.\.venv\Scripts\python.exe verify_model_math.py
```

Then run the JavaScript side from `frontend/`:

```powershell
node scripts/verify-model.mjs
```

The Python script writes `ml/model_math_fixture.json` from a deterministic feature vector. The JavaScript script recomputes the logits and probabilities from the exported coefficients and fails if they differ.

`ml/candidate/browser_fixture.py` now measures the full browser pipeline instead of only the coefficients. It transpiles the real `frontend/src/imageModel.ts` with the project's TypeScript (no hand-copied duplicate), feeds 2 synthetic images plus 12 deterministic test-split photos through headless Chrome, and compares decode → resize → grayscale → HOG → logits against Pillow + scikit-image. Latest run: 14/14 category agreement, feature max abs difference 3.1e-6, cosine similarity 0.99999993, max logit difference 1.6e-5, max probability difference 2.5e-6. The browser resize reproduces Pillow's 22-bit fixed-point bilinear `ImageOps.fit`, and `extractHog` mirrors scikit-image's hard binning and partial-border gradients. The small remainder comes from Chrome's JPEG decode and colour management, not from the algorithm.

## Coverage limits

The classifier supports only `Infrastructure` and `Sanitation`. `Public Safety`, `Environment`, `Public Spaces`, `Other`, potholes (as a separate source folder), and illegal parking are outside the current labels. `Flooding` and `Drainage` are not supported as separate classes: no verified flood dataset is on disk, and the drainage archive only holds leaf-density close-ups. The 89% holdout result is same-source evaluation, not evidence of local barangay accuracy. Do not retrain or overwrite the artifact without explicit authorization and a fresh evaluation.

The dataset audit and split plan in `train-model/reports/dataset_audit.json`, `train-model/reports/civicai_plan.json` and `train-model/prepared/civicai-3class/manifest.csv` are evidence for a possible future retrain; they are not a model change. Any new class (including `Flooding`) requires a new artifact, updated `imageModel.ts`, updated frontend category display, and a new evaluation before it can be claimed as supported.

## Candidate model (trained, not deployed)

`ml/candidate/` holds a separately trained artifact from the 2026-12 plan plus its evaluation. On the 598-image grouped test split it scores 81.1% accuracy / 80.4% balanced accuracy, which is not comparable to the shipped model's 89.04% because the data, class balance and split differ. It is not copied into `public/`, and `frontend/public/models/civicai-image-model.json` was not modified. See `ml/candidate/README.md`.

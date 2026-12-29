# Turnwise on a Mac: the first version

These are the notes for the older version of Turnwise, which ran on a Mac. They are kept for reference. For the current version, see the [README](README.md).

Links that start with `127.0.0.1` only work on a Mac that is running this version.

## Turnwise — Phase 9 · Private remote access

See the [NetBird setup and department guide](REMOTE.md) for the signed Android app, manager certificate and device access.

## Turnwise — Phase 8 · Manager and admin dashboard

Run **Open Team Dashboard.command** or open the [dashboard](http://127.0.0.1:8766/). See the [dashboard guide](DASHBOARD.md) for credentials, employee access, analytics, privacy and reports.

## Turnwise — Phase 7 · Employee mobile app

Run **Open Employee App.command** on this Mac. See the [Flutter app guide](mobile/README.md) for employee accounts, privacy controls, feedback and Android USB setup.

## Turnwise — Phase 6 · Speaker separation and privacy

[Employee coach](http://127.0.0.1:8765/) · [Team dashboard](http://127.0.0.1:8766/) · [Privacy guide and demo](speech/PRIVACY.md)

## Turnwise — Phase 5 · Local speech recognition

Open the [coach](http://127.0.0.1:8765/) and choose **Load sales demo** to try a bilingual work excerpt. See the [audio guide](speech/README.md) for importing, labeling and correcting recordings.

## Turnwise — Phase 4 · Local Qwen3 fine-tuning

Open **Train Qwen.command** or read the [MLX training guide](training/MLX.md). Training only uses approved examples.

## Turnwise — Phase 3 · Training data

Open the [training editor](http://127.0.0.1:8765/training) to review synthetic drafts or label your own work examples. See the [step-by-step guide](training/README.md) for a worked example and export instructions.

## Turnwise — Phase 2 · Local knowledge library

Open **Start Coach.command** in Finder, keep its Terminal open, then visit [Knowledge library](http://127.0.0.1:8765/library). If a previous tab still shows Phase 1, refresh it.

1. Choose **Choose Files** under **Add books & documents**. Select one or more PDFs with selectable text, UTF-8 TXT files or Markdown notes you can use.
2. Click **Add to library**. Keep this page open until each file appears under Documents. Large books take longer. Check skipped pages. Scanned pages require OCR beforehand. Encrypted books need an unlocked copy.
3. Type a question in **Ask your library** and click **Find an answer**. Expand the filename to verify the passage. PDF numbers count from the first physical page, including covers. TXT and MD use passage numbers.
4. Use **Conversation coach** and review a transcript. A scored report checks the library automatically for reading advice. Books cannot modify the point rules.
5. **Remove** deletes the local indexed copy and leaves the original alone. To replace a book, remove it and add the new file. Identical bytes are skipped, even if renamed. Different revisions can coexist.

Try the included original sample in `examples/Coaching field guide.pdf`. Ask “What should I do when a customer asks me to repeat an explanation?” and check page 2. Remove the sample if you only want your material.

### Storage and maintenance

The unencrypted local SQLite database in `knowledge/library.sqlite3` stores filenames, normalized text and embeddings. Protect it like the original documents. No original file copy is kept. The coach does not save questions or transcripts. Only use trusted files. The app handles one task at a time, up to 50 MiB, 2,000 PDF pages and 8,000 passages per file. No EPUB, image reading or OCR. Check extracted text for complex layouts and nonstandard fonts.

Ollama embeds overlapping passages with qwen3-embedding:0.6b. NumPy ranks by cosine similarity. Qwen3 8B receives up to four passages and selects one for a short answer. Check source relevance manually. Retrieval can miss material and generated advice can overstate it. Coaching retrieval uses detected behaviors and the first 1,000 characters of the excerpt. The knowledge base is shared across roles. No model training occurs.

To rebuild the environment on a fresh Mac with Python 3.14 and Ollama, run in this folder

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
ollama pull qwen3:8b
ollama pull qwen3-embedding:0.6b
.venv/bin/python -m unittest
.venv/bin/python app.py --open
```

### Input

Use authorized, de-identified work excerpts only. Up to 40 turns and 3,500 characters, one per line. Keep one employee per transcript. Use English labels even for Telugu text.

    Customer: Could you explain this again?
    Employee: How many times should I tell you?

Manager and Colleague are also valid context labels. The app trusts your labels. Reports have English feedback and quote the full employee turn.

### How scoring works

The app sends the excerpt to local Ollama for a privacy check, then uses the same pretrained model to select matching rules. Python checks turn IDs and role eligibility, suppresses duplicates and limits deductions to one per turn. Ownership requires a follow-up or time cue using a limited phrase list. Edit rules.json and restart to adjust the group, points, criterion, practice advice or optional role. Role points reflect observable actions only. They do not verify technical facts.

Use reports for practice with human review. The model can miss private content, reject valid work, or misinterpret context. Nothing here validates employee performance. The app has no history database, external APIs or transcript logging. Browser and Ollama behavior are separate. Never expose this single-user server to the network.

### Checks

Run `.venv/bin/python -m unittest` for offline tests and `.venv/bin/python samples.py` for six synthetic live model examples. These examples helped calibrate the prompt and cannot measure general accuracy. Test on fresh, independently labeled conversations before expanding use. The synthetic model examples test the base scorer separately from retrieval.

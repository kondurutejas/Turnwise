# Turnwise training examples

Open [Training data](http://127.0.0.1:8765/training) after launching Start Coach.command. The starter file contains 30 synthetic situations in three language styles. Every row begins as an unverified draft. Review Telugu wording with a fluent speaker and check the behavior against the rule. English coaching targets match the current app.

## Create one record

1. Select **+ New example**. Choose Support and Mixed. Use the scenario ID `invoice-download` and the train split.
2. Paste these two lines into Conversation.

       Customer: Invoice download అవ్వట్లేదు.
       Employee: అన్ని invoices కి ఇదే సమస్యా లేక ఈ నెల invoice కి మాత్రమేనా?

3. Choose **+ Add behavior**, employee turn 2 and **diagnosis**. Turn numbers count everyone, starting with 1. Write “The employee checks whether the failure affects all invoices or only this month’s.” For the suggestion write “Compare the error with a previous month’s successful download.”
4. Click **Save draft**. Find the record again by searching for invoice-download. Verify the text, role, evidence and labels. Check the review box and choose **Approve & save** only when satisfied.
5. Choose **train.jsonl** under Export reviewed examples. A split with zero approvals has no download. Only train.jsonl is for fitting. Use validation.jsonl for tuning and test.jsonl once for final evaluation. Each line contains system, user and assistant messages matching the live evaluator. Point weights stay in rules.json.
6. For an English translation, create another example with the same ID and split. Use a new ID for unrelated conversations. Leaving the ID blank automatically creates one.

## Review standards

- Use only work conversations cleared for training. Remove names, contacts, account IDs, identifying details and private content from all fields before entry. The simple checks do not anonymize data. Avoid identifying scenario IDs.
- Keep the context needed to interpret the employee’s words. Never penalize a customer’s behavior, quoted criticism, dialect or reasonable disagreement. Mark **Neutral** when none of the rules apply. Add separate annotations for distinct supported actions. Use one issue per turn.
- Keep related conversations, translations and paraphrases together. Duplicate checks cannot recognize independently labeled paraphrases. When possible, separate speakers across splits. Recheck turn numbers after editing.
- The initial split has 24 train, 3 validation and 3 test scenarios (72, 9 and 9 records). The small test set covers only technical savviness. Before judging accuracy, expand it with independent neutral and negative cases, longer exchanges and locally reviewed language variation.
- Save a previously approved record as a draft to revoke its approval. Re-export after changes. Old downloads are separate copies.

## Local files

The unencrypted database at training/local/annotations.sqlite3 stores your edits. Protect it and downloads. The starter.jsonl file initializes a new database once. Editing that file will not change live rows. The coach and library do not automatically contribute conversations. No fine-tuning occurs in the editor.

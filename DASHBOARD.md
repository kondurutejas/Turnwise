> This describes the older version that ran on this Mac. See the [cloud guide](CLOUD.md) for the current one.

# Turnwise team dashboard

Open **Open Team Dashboard.command** or visit [the dashboard](http://127.0.0.1:8766/) on this Mac. If the coach is stopped, start Ollama first. Signing in works separately from employee login. The dashboard signs out on refresh, server restart or after eight hours.

## Access

The first start creates separate admin and department passwords in the local, Git-ignored mobile_state directory.

| Local file | Permissions |
| --- | --- |
| Admin login.txt | View all team reports and manage employee accounts |
| Manager.<Department> login.txt | View only the assigned department, including exports |

Protect these files. Anyone with this Mac user account can read the credentials. See [private remote access](REMOTE.md) for department policies. There is no audit trail. Sign out before sharing the screen. Do not distribute the database or credentials with the app.

## Try the full workflow

1. Sign in as admin. Open **Employees** and choose **Add employee**. Pick Sales, Support or Engineering. Provide the employee their own ID and passphrase privately.
2. Use the [Flutter app](mobile/README.md) to submit a fictional work example. Confirm any speech labels and choose **Review & save feedback**. Recording alone does not create a score.
3. Open **Overview**. The dashboard refreshes the report every 30 seconds while visible. The activity chart counts reviews in the seven calendar days ending on the selected day. The cards and employee table cover just that day, using the Mac clock.
4. In **Daily reports**, choose a date and optional job role, then **Export CSV**. The file contains names, IDs, current roles, review counts and points. Store it privately. There are no clips, quotes, practice text or private conversation counts.
5. Use **Employees → Edit** to change a name, role or password. Leave the passphrase blank to keep it. Changes and disabling end the employee’s existing session. Re-enable access to let them sign in again. History stays attached to the same ID. Role filters use current roles. Managers can only see reviews tagged with their own department for current team members.

## Reading the results

Only saved employee app reviews count. The standalone web coach has no employee identity. Issue points are signed deductions. Net points add positive, issue and technical savviness points. A dash means no reviews. A zero can mean a review with no points. More reviews can generate more points. Discuss examples with employees and check AI errors before drawing conclusions.

The privacy card polls every three seconds for the latest screening state across this Mac for admins or within the assigned department for managers. It does not identify a speaker, expose a microphone or show the contents of any conversation. Personal and uncertain results block scoring. The card stays on the last result until another check, a Mac privacy change or restart. A mobile employee's local pause is separate. The status is advisory and should never be used as performance evidence.

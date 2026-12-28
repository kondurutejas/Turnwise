> This describes the older version that ran on this Mac. See the [cloud guide](CLOUD.md) for the current one.

# Turnwise private remote access

This Mac hosts the model, database and two private HTTPS endpoints. Keep the Mac online and awake, with Ollama, NetBird and **Start Coach.command** running. Remote access stops when the Mac sleeps. Restart the coach after a reboot. Keep the admin console at [127.0.0.1:8766](http://127.0.0.1:8766/) on the Mac.

## Network controls

In [NetBird](https://app.netbird.io), keep the free workspace dedicated to Turnwise. An account owner counts toward the five-user limit. Check **Access Control** before enrolling a device. Use the following one-way TCP policies with **Default** disabled. The destination group contains only this Mac (100.75.95.215). Never use All as a source or expose ports on the router.

| Source group | Destination | TCP port | Purpose |
| --- | --- | --- | --- |
| Turnwise Employees | Turnwise Mac | 9443 | Employee app only |
| Turnwise Managers | Turnwise Mac | 8443 | Read-only department dashboard |

Use individual NetBird accounts with ordinary user permissions. Invite the employee or manager through NetBird. Install [NetBird](https://netbird.io/download) on their device. After sign-in, match the new peer to its owner and assign the device to its source group. Never give staff the network owner login. New devices outside these groups should have no access. Confirm neither group can reach other services. See [NetBird access policies](https://docs.netbird.io/manage/access-control/manage-network-access).

## Android employees

1. In the local Turnwise admin dashboard choose **Employees → Add employee**. Select department and job role separately. Department sets visibility. Role selects the scoring rubric.
2. Give the employee their credentials privately and the signed [Android release](mobile/build/app/outputs/flutter-apk/app-release.apk). A prior debug APK uses a different signature. Finish any draft before uninstalling a debug copy. Saved reviews stay on the Mac.
3. Connect NetBird. Enter **100.75.95.215** as the Mac NetBird IP and sign in. Leave the IP blank only for a simulator or Android USB port forwarding. No browser certificate install is required for the app.
4. Test on mobile data with Wi-Fi off using a fictional work excerpt. Review and save it. Confirm it appears in the correct department and disappears from view when signing in as a different department manager.

## Test on the paired iPhone 16 Pro

1. Keep this Mac awake and Turnwise running. Install [NetBird](https://netbird.io/download) on your own iPhone. Sign into the same NetBird workspace and allow its VPN configuration. Use a separate ordinary NetBird account for each employee.
2. On the Mac open [Peers](https://app.netbird.io/peers). Match the iPhone by its displayed NetBird IP. On **the iPhone row** choose **Add Groups → Turnwise Employees → Save Groups**. Keep the Mac in Turnwise Mac only. The Default rule should stay disabled.
3. Unlock the iPhone, connect it to this Mac with a USB data cable, trust the Mac if asked, and double-click **Install Turnwise on iPhone.command** in the project folder. The release is signed for this paired phone. The initial development profile expires January 1, 2027 at 12:08 UTC. After expiry, rebuild using Xcode with a refreshed development profile. The separate Open Employee App shortcut launches a simulator.
4. Unplug USB, disable Wi-Fi, check cellular data and NetBird are connected. Enter **100.75.95.215** in Turnwise, then sign in with the local **mobile_state/Pilot login.txt** credentials and choose **Start work session**.
5. Paste the following fictional exchange and tap **Review & save feedback**. This adds one pilot review to the real database.

       Customer: I need a laptop for my office.
       Employee: What is your budget and which features matter most?

6. Confirm the review count increases by one on the phone and in the [Mac dashboard](http://127.0.0.1:8766/) for Sales. Submit the fictional example below. Expect a private or blocked result and an unchanged count.

       Colleague: Can we meet today?
       Employee: మా అమ్మ hospital లో ఉంది.

7. While the phone is only in Turnwise Employees, the manager address on port 8443 should be unreachable. A certificate warning means the host was reachable. Do not continue past it. Check group membership and policies. To test the VPN dependency, sign out, disconnect NetBird and try to sign in again. It should fail. Reconnect NetBird afterwards.

## Managers

Use the matching credential file under mobile_state for each department. Give only the assigned credentials to each manager through a private channel. There is one account per department. The old generic manager account is blocked. Local administrators retain full access.

| Department | Username | Local credential file |
| --- | --- | --- |
| Sales | manager.sales | Manager.Sales login.txt |
| Support | manager.support | Manager.Support login.txt |
| Engineering | manager.engineering | Manager.Engineering login.txt |

1. Connect NetBird on the manager’s computer. Obtain only the [public dashboard certificate](mobile_state/remote/Turnwise-Manager.cer) over a trusted channel. Verify its SHA-256 fingerprint independently with the Mac owner.
2. Use the managed browser or OS trust settings to trust that specific server certificate for HTTPS on 100.75.95.215. On a Mac, import the file into the login keychain, open the certificate and set the SSL trust setting for that certificate. Never bypass certificate warnings. If a device policy prevents this, ask its administrator to deploy the certificate.
3. Visit [the private dashboard](https://100.75.95.215:8443/) and sign in. If a certificate error remains, stop and verify the address, time and certificate.

Dashboard certificate SHA-256

    C0:AB:65:63:8C:06:AC:83:46:FC:A4:00:44:4B:02:96:D5:6F:88:66:FA:92:81:78:C7:CE:62:41:A3:0D:C6:93

A manager can see only their current department’s employees and reviews recorded in that department. After a transfer, previous reviews are available only to the local admin and the employee. Reviews predating department tagging are also excluded from manager reports. Each department has its own most recent mobile screening status. No audio, transcript or private conversation count is provided. Department status resets when the coach restarts. Treat exported reports as confidential.

## Operations

- Remove departed users and their peers from NetBird and disable their Turnwise employee account. If a manager leaves, remove network access and use **Rotate Manager Login.command** to rotate their department password before reassigning it.
- Keep mobile_state private, including certificates’ private keys, passwords and the Android signing key. Back it up securely. Never send the directory to other users. Only the public .cer file is intended for managers.
- Both private certificates expire December 25, 2027. Renew before expiry. A new mobile certificate requires an updated app build with the new public certificate. An IP change also requires reissuing certificates and updating the configured VPN address. Existing listeners close when the configured network is unavailable.
- To disable both remote listeners, remove the empty mobile_state/remote/enabled marker and allow ten seconds. Recreate it to re-enable. Stop the coach for immediate shutdown including in-flight requests.

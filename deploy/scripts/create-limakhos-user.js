// Turns a normally signed-up account into the reserved user `limakhos` (the owner of the seed studies).
//
// Why: signup refuses any username containing "limakhos" (LameName, impersonation guard), so the account cannot be
// created through the form. Sign up as something else first, then rename it here. Run via create-limakhos-user.sh.
// Works on a fresh account (it only moves the user document and drops its login sessions); idempotent.
//
//   mongo lidraughts --eval "var FROM='myfirstname';" create-limakhos-user.js
var TARGET = 'limakhos';
if (typeof FROM === 'undefined') throw new Error('set var FROM=<username you signed up with>');
var from = FROM.toLowerCase();
var users = db.user4;

if (users.count({ _id: TARGET })) {
  print('user ' + TARGET + ' already exists, nothing to do');
} else {
  var u = users.findOne({ _id: from });
  if (!u) throw new Error('no user ' + from + ' (sign up first at /signup)');
  u._id = TARGET;
  u.username = TARGET;
  users.insert(u);
  if (!users.count({ _id: TARGET })) throw new Error('could not create ' + TARGET);
  users.remove({ _id: from });
  // sessions point at the old id: drop them so the next request logs in again as the new user
  var s = db.security.remove({ user: from });
  print('renamed ' + from + ' -> ' + TARGET + ' (' + s.nRemoved + ' session(s) dropped; log in again as ' + TARGET + ' with the same password)');
}

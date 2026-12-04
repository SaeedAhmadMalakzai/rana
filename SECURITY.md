# Security

## Reporting a problem

Please do not open a public issue for a security problem.

Use GitHub's private report instead: on this repository open the **Security** tab and choose **Report a vulnerability**. Only the maintainer can read it.

Say what you found, how to reproduce it, and what someone could do with it. I read these reports and will answer as soon as I can.

## What counts

- Anything that lets someone sign in as another person, read another organisation's unpublished entries, or change records they have no right to change.
- Anything that lets a visitor of the public site write data or reach an internal route.
- Personal details of people who received aid becoming readable by the public.
- A secret, a personal detail or a local file path that ended up in the repository.

## Please do not

Test against the live site in a way that writes data, sends mail or slows it down. Run the project on your own computer for that; the README shows how.

## Supported version

Only the `main` branch is maintained.

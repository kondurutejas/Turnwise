#!/bin/zsh
set -e
cd "${0:A:h}"
echo "Enter Sales, Support or Engineering to replace that department's password."
echo "Existing manager sessions for this department will be revoked."
read "department?Department: "
.venv/bin/python -c 'import admin,sys; admin.rotate(sys.argv[1].strip().title())' "$department"
echo "Updated the department login file under mobile_state."
open "$PWD/mobile_state"

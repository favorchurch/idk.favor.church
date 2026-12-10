# Sensitive categories (PROPOSED, pending Marco)

Status: **proposed** in the road-to-gold handover, section 6, item 2. Not decided. Marco may make
the list shorter, or empty. Until he decides, Bananabot uses it **conservatively**: when unsure
whether a change touches one of these, it does, and Bananabot escalates with reason `policy`.

| Category | Examples of what is in it |
|---|---|
| safeguarding | Child and vulnerable-adult protection, incident reporting, who may be alone with whom |
| money | Giving, reimbursements, budgets, payment methods, prices that commit Favor to spend |
| legal | Contracts, consent, data protection, anything that states an obligation in law |
| people-matters | Hiring, discipline, leave, pay, performance, anything about a named staff member |
| pastoral-care | Counselling, crisis response, confidential care, how a person in need is handled |

What is **not** on the list, by the founder's decision: a date, a deadline, a cut-off, a price that a
source settles for an event, or who is responsible. Bananabot publishes those.

The code keeps the same proposed list as `proposedSensitiveCategories` in
`src/domain/idk/steward.ts`. A change here changes it there, in the same pull request.

Open: where the list finally lives, who may change it, and how a change is audited (stewardship
design, section 5, question 1).

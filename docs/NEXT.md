# Next

State: ready
Item: 2.1 Job state machine in the shared package: transitions, unassign, required failure reason, and which actions a dispatcher may take versus the system. Every allowed and refused move tested.
Branch: none
Stacking: off

## Where to resume

1. Phase 1 is done: 1.1 to 1.7. 1.7 (demo button) is approved on step/1.7-demo-button; the owner pushes and merges it.
2. 2.1 lives in packages/shared and touches no database. Statuses and the moves allowed are in PRODUCT.md's Domain rules: created, assigned, picked_up, in_transit, delivered, failed, cancelled; unassign returns assigned to created; a failed job needs a reason.
3. Dispatchers assign, unassign and cancel; pick up, start delivery, deliver and fail belong to the simulation ("system"). There is one user role, dispatcher (1.6).
4. The state machine is used by the API, the worker and the web app, so apps/web will import `@relay/shared` again; its Dockerfile then needs the COPY line for packages/shared back (STATUS.md Findings).
5. Optional, carried over: add a README line under Checks saying CI runs the Gate and the image builds on every PR.

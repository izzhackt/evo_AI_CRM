# syntax=docker/dockerfile:1@sha256:87999aa3d42bdc6bea60565083ee17e86d1f3339802f543c0d03998580f9cb89

ARG TARGETARCH
FROM scratch AS knowledge-sops-amd64
ADD --checksum=sha256:154dfe4cd70554bdd82b98e4cd4acf191d43d01ead6f00a73477aa44c4ac42ef https://github.com/getsops/sops/releases/download/v3.13.2/sops-v3.13.2.linux.amd64 /sops
FROM scratch AS knowledge-sops-arm64
ADD --checksum=sha256:78abf2e15c86250a1553ae6f53aba96be6b2a8126f160b1534959add3467ad76 https://github.com/getsops/sops/releases/download/v3.13.2/sops-v3.13.2.linux.arm64 /sops
FROM knowledge-sops-${TARGETARCH} AS knowledge-sops

FROM node:22-bookworm-slim@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3 AS deps

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
COPY scripts/checks/check-node-runtime.mjs ./scripts/checks/check-node-runtime.mjs
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
  npm ci --no-audit --no-fund

FROM node:22-bookworm-slim@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3 AS document-source-native
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev linux-libc-dev \
  && rm -rf /var/lib/apt/lists/*
COPY scripts/document-source/launcher.c /build/launcher.c
COPY scripts/document-source/seal.c scripts/document-source/seal-policy.h /build/
RUN mkdir -p /out/runtime /out/proof \
  && gcc -std=c11 -O2 -Wall -Wextra -Werror -fPIC -shared -I/usr/local/include/node -Wl,-z,relro,-z,now /build/seal.c -o /out/runtime/seal.node \
  && gcc -std=c11 -O2 -Wall -Wextra -Werror -Wl,-z,relro,-z,now /build/launcher.c -o /out/runtime/launcher \
  && gcc -std=c11 -O2 -Wall -Wextra -Werror -pthread -DEVO_DOCUMENT_TEST -Wl,-z,relro,-z,now /build/launcher.c -o /out/proof/launcher.test

FROM document-source-native AS university-template-native
RUN mkdir -p /out/template/runtime /out/template/proof \
  && cp /out/runtime/seal.node /out/template/runtime/seal.node \
  && gcc -std=c11 -O2 -Wall -Wextra -Werror -DEVO_UNIVERSITY_TEMPLATE -Wl,-z,relro,-z,now /build/launcher.c -o /out/template/runtime/launcher \
  && gcc -std=c11 -O2 -Wall -Wextra -Werror -pthread -DEVO_UNIVERSITY_TEMPLATE -DEVO_DOCUMENT_TEST -Wl,-z,relro,-z,now /build/launcher.c -o /out/template/proof/launcher.test

FROM deps AS university-template-assets
COPY scripts/document-source/bootstrap.mjs ./scripts/document-source/bootstrap.mjs
COPY scripts/university-template ./scripts/university-template
COPY src/lib/server/university-template-preflight.ts src/lib/server/university-form-docx.ts src/lib/server/university-form-pdf.ts ./src/lib/server/
COPY src/lib/university-form-fields.ts src/lib/student-profile-fields.ts src/lib/university-template-preview.ts src/lib/university-template-page.ts ./src/lib/
COPY src/lib/university-form-export-contract.ts src/lib/university-form-render.ts src/lib/university-form-registry.ts src/lib/document-package.ts ./src/lib/
COPY src/lib/platform-student-profile-fields.ts src/lib/platform-access.ts src/lib/fixed-role-policy.ts src/lib/roles.ts ./src/lib/
COPY src/lib/server/action-form-fields.ts ./src/lib/server/
COPY src/lib/portal/upload-limits.ts ./src/lib/portal/upload-limits.ts
COPY assets/fonts/NotoSans-Regular.ttf assets/fonts/OFL.txt ./assets/fonts/
RUN node scripts/university-template/build.mjs /out

FROM node:22-bookworm-slim@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3 AS university-template-runtime
COPY --from=university-template-native --chown=0:0 --chmod=0555 /out/template/runtime/ /opt/evo-university-template-runtime/
COPY --from=university-template-assets --chown=0:0 --chmod=0555 /out/runtime/ /opt/evo-university-template-runtime/
USER 1001:1001
CMD ["/opt/evo-university-template-runtime/launcher"]

FROM university-template-runtime AS university-template-runtime-test
USER root
RUN apt-get update && apt-get install -y --no-install-recommends qpdf \
  && rm -rf /var/lib/apt/lists/*
COPY --from=university-template-native --chown=0:0 --chmod=0555 /out/template/proof/launcher.test /opt/evo-university-template-runtime/launcher.test
COPY --from=university-template-assets --chown=0:0 --chmod=0555 /out/proof/ /opt/evo-university-template-runtime/
COPY --from=university-template-native --chown=0:0 --chmod=0555 /out/template/runtime/seal.node /opt/evo-university-template-runtime/canvas-compatibility/seal.node
COPY --from=university-template-native --chown=0:0 --chmod=0555 /out/template/runtime/seal.node /opt/evo-university-template-runtime/fill-proof/src/lib/server/seal.node
USER 1001:1001
CMD ["node", "--test", "/opt/evo-university-template-runtime/test-harness.mjs"]

FROM deps AS document-source-assets
COPY scripts/document-source ./scripts/document-source
COPY src/lib/server/document-source-preflight.ts ./src/lib/server/document-source-preflight.ts
COPY src/lib/portal/upload-limits.ts ./src/lib/portal/upload-limits.ts
RUN node scripts/document-source/build.mjs /out

# Narrow real-runtime test target; no Next build, app configuration or credentials.
FROM node:22-bookworm-slim@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3 AS document-source-runtime
COPY --from=document-source-native --chown=0:0 --chmod=0555 /out/runtime/ /opt/evo-document-runtime/
COPY --from=document-source-assets --chown=0:0 --chmod=0555 /out/runtime/ /opt/evo-document-runtime/
USER 1001:1001
CMD ["/opt/evo-document-runtime/launcher"]

FROM document-source-runtime AS document-source-runtime-test
USER root
RUN apt-get update && apt-get install -y --no-install-recommends qpdf \
  && rm -rf /var/lib/apt/lists/*
COPY --from=document-source-native --chown=0:0 --chmod=0555 /out/proof/launcher.test /opt/evo-document-runtime/launcher.test
COPY --from=document-source-assets --chown=0:0 --chmod=0555 /out/proof/ /opt/evo-document-runtime/
USER 1001:1001
CMD ["node", "--test", "/opt/evo-document-runtime/test-harness.mjs"]

FROM node:22-bookworm-slim@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3 AS builder

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-bookworm-slim@sha256:6c74791e557ce11fc957704f6d4fe134a7bc8d6f5ca4403205b2966bd488f6b3 AS runner

WORKDIR /app

ARG EVO_IMAGE_SOURCE
ARG EVO_IMAGE_REVISION
ARG EVO_IMAGE_VERSION

LABEL org.opencontainers.image.source="${EVO_IMAGE_SOURCE}" \
      org.opencontainers.image.revision="${EVO_IMAGE_REVISION}" \
      org.opencontainers.image.version="${EVO_IMAGE_VERSION}"

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV EVO_RELEASE_REVISION="${EVO_IMAGE_REVISION}"
ENV EVO_RELEASE_VERSION="${EVO_IMAGE_VERSION}"

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs --home-dir /app nextjs \
  && mkdir -p /app/output \
  && chown -R nextjs:nodejs /app

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/platform-knowledge-import.mjs ./scripts/import-platform-knowledge-bundle.mjs
# Operator CLI for the WhatsApp history import (docs/runbooks/whatsapp-history-import.md).
# Dependency-free (node: built-ins only), so it is copied as is, not bundled.
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/scripts/import/waha-history-import.mjs ./scripts/waha-history-import.mjs
# Operator CLI for the Vault-backed WAHA runtime binding (docs/runbooks/whatsapp-go-live.md).
# Dependency-free (node: built-ins only), so it is copied as is, not bundled.
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/scripts/maintenance/waha-runtime-binding.mjs ./scripts/waha-runtime-binding.mjs
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/document-recognition-worker.mjs ./document-recognition-worker.mjs
# Operator batch (migration 333): sorts amoCRM-imported files into checklist kinds; run by hand as
# `docker exec evo-crm-app-1 node /app/document-classification-batch.mjs --organization-id <uuid> [--dry-run]`.
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/document-classification-batch.mjs ./document-classification-batch.mjs
COPY --from=document-source-runtime --chown=0:0 /opt/evo-document-runtime/ /opt/evo-document-runtime/
COPY --from=university-template-runtime --chown=0:0 /opt/evo-university-template-runtime/ /opt/evo-university-template-runtime/

COPY --from=knowledge-sops --chown=0:0 --chmod=0555 /sops /usr/local/bin/sops
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/knowledge-maintenance.mjs ./knowledge-maintenance.mjs
# Telephony background job (docs/archive/plans/2026-10-16-telephony-plan.md 5.3): run by the host timer
# deploy/telephony/ as `docker exec evo-crm-app-1 node /app/telephony-maintenance.mjs`.
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/telephony-maintenance.mjs ./telephony-maintenance.mjs
# AI agents background reconcile (docs/runbooks/ai-agents-managed.md): run by a host timer as
# `docker exec evo-crm-app-1 node /app/ai-agents-maintenance.mjs`; a no-op without EVO_ANTHROPIC_API_KEY.
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/ai-agents-maintenance.mjs ./ai-agents-maintenance.mjs
# Case deadline watch («Сторож сроков», migration 380): run by a host timer as `docker exec evo-crm-app-1 node /app/case-deadline-watch.mjs --apply`;
# dry run without `--apply`; no Claude call.
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/case-deadline-watch.mjs ./case-deadline-watch.mjs
# WhatsApp connection alert (docs/runbooks/whatsapp-go-live.md, «Тревога об отключении и тишине»): run by the host
# timer deploy/whatsapp/ as `docker exec evo-crm-app-1 node /app/whatsapp-health-maintenance.mjs`; a no-op unless
# EVO_PLATFORM_WAHA_INGRESS_ENABLED=1 (WAHA part) or EVO_PLATFORM_WAZZUP_INGRESS_ENABLED=1 (Wazzup part).
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/whatsapp-health-maintenance.mjs ./whatsapp-health-maintenance.mjs
# Wazzup operator commands (docs/runbooks/wazzup-whatsapp.md): the key arrives on stdin, never in argv; run as
# `docker exec -i evo-crm-app-1 node /app/wazzup-ops.mjs <command>` only with the owner's go-ahead.
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/wazzup-ops.mjs ./wazzup-ops.mjs
# Funnel broadcast (migration 483): run by the host timer deploy/whatsapp-broadcast/ as
# `docker exec evo-crm-app-1 node /app/funnel-broadcast.mjs`; sends nothing while broadcasts are switched off in the CRM.
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/funnel-broadcast.mjs ./funnel-broadcast.mjs
# Gmail sync of «Партнёры»: run by the host timer deploy/b2b-gmail/ as
# `docker exec evo-crm-app-1 node /app/b2b-gmail-sync.mjs`; does nothing until an administrator connects the mailbox.
COPY --from=builder --chown=nextjs:nodejs --chmod=0555 /app/.next/b2b-gmail-sync.mjs ./b2b-gmail-sync.mjs

USER nextjs

EXPOSE 3000

CMD ["node", "server.js"]

# syntax=docker/dockerfile:1

# ---- build stage: full Go toolchain, never shipped ----
# --platform=$BUILDPLATFORM: compile natively on the build machine and
# cross-compile with GOARCH, instead of slow QEMU emulation.
FROM --platform=$BUILDPLATFORM golang:1.27 AS build
WORKDIR /src

# Copy only the module files first: this layer (the dependency download)
# stays cached until go.mod/go.sum change.
COPY go.mod go.sum ./
RUN go mod download

COPY . .
# BuildKit fills these from --platform (linux/arm64 for ECS, the host's
# platform for docker compose). No default value: a default such as
# "=amd64" would override --platform and silently build the wrong binary.
ARG TARGETOS
ARG TARGETARCH
# CGO_ENABLED=0 -> static binary with no libc dependency, so it runs on
# Alpine (which uses musl, not glibc) without problems.
# -trimpath and -s -w: reproducible paths, no debug symbols -> smaller binary.
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/ ./cmd/...

# ---- runtime stage: small Alpine base (~8 MB), no Go toolchain ----
# Alpine already ships CA certificates. The app uses UTC only, so no tzdata.
FROM alpine:3.24
# Create an unprivileged system user; the app never runs as root.
RUN addgroup -S app && adduser -S -G app app
COPY --from=build /out/ /app/
USER app
EXPOSE 8080
# CMD (not ENTRYPOINT) so compose / an ECS command override can run
# /app/migrate or /app/seed from the same image.
CMD ["/app/api"]

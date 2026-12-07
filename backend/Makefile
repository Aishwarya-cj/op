.PHONY: build-SharpApiFunction

# Builds a clean, lean Lambda deployment artifact containing only runtime code
# and production dependencies (excludes local SQLite DB, GLB files, tests, and .env).
build-SharpApiFunction:
	cp lambda.js package.json package-lock.json "$(ARTIFACTS_DIR)/"
	cp -R src "$(ARTIFACTS_DIR)/src"
	cd "$(ARTIFACTS_DIR)" && npm ci --omit=dev

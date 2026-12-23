.PHONY: setup run run-router run-live build clean

setup:
	npm install

# The site on http://localhost:5173, using the local router (make run-router).
run:
	npm run dev

run-router:
	xconn serve -c router.dev.yaml

# The production build on http://localhost:4173, using the live router.
run-live: build
	npx vite preview

build:
	npm run build

clean:
	rm -rf dist/ node_modules/

# Libraries the 3D view uses

`../../shop/vendor/three.js` and `../../shop/vendor/clip.js` are built from the two files here, so the page never depends on another website. To rebuild them, in an empty folder outside this repository:

    npm i three@0.188.0 clipper-lib@6.4.2 earcut@3 esbuild
    NODE_PATH=node_modules npx esbuild <repo>/src/vendor/three.js --bundle --minify --format=esm --legal-comments=eof --outfile=<repo>/shop/vendor/three.js
    NODE_PATH=node_modules npx esbuild <repo>/src/vendor/clip.js --bundle --minify --format=esm --legal-comments=eof --banner:js='/* clipper-lib 6.4.2: Boost Software License 1.0, Angus Johnson and Timo. earcut 3: ISC License, Copyright Mapbox. */' --outfile=<repo>/shop/vendor/clip.js

Three.js is MIT, clipper-lib is Boost, and earcut is ISC.

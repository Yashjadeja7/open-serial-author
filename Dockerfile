# The web version of the writing desk, served by a tiny Node server with the same security headers as
# every other host (lib/web-headers.js). Nothing is stored here: work is in each visitor's
# browser, and in their account if they have one (ACCOUNTS_URL and APP_URL turn on signing in).
#   docker build -t writing-desk .
#   docker run -p 8080:8080 -e READER_APP_URL=https://reader.example/ writing-desk
FROM node:22-alpine
WORKDIR /app
COPY . .
RUN node bin/build-web.js --out dist-web
ENV HOST=0.0.0.0 PORT=8080
EXPOSE 8080
USER node
CMD ["node", "bin/serve-web.js", "--dir", "dist-web"]

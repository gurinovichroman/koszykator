# The error report server. Built from the repository root: no dependencies,
# Node runs the TypeScript sources directly.
FROM node:24-alpine
WORKDIR /srv
COPY server/package.json server/*.ts ./
# A new volume takes this folder's owner, so the server can write without root.
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
EXPOSE 8080
USER node
CMD ["node", "start.ts"]

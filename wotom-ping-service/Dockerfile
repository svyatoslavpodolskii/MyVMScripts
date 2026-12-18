FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /ping-service .

FROM alpine:3.21
RUN apk add --no-cache iputils
COPY --from=build /ping-service /usr/local/bin/ping-service
USER 0:0
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/ping-service"]

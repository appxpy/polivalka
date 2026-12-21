FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -o /polivalka ./cmd/polivalka

FROM scratch
COPY --from=build /polivalka /polivalka
COPY dist /dist
USER 65534:65534
EXPOSE 8080 8081
ENTRYPOINT ["/polivalka"]

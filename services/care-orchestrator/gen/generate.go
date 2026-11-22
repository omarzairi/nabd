// Package gen documents how the generated contract clients are produced. The generated code is
// versioned so that the service builds without any code generator installed:
//
//   - gen/proto      gRPC client of nabd.coverage.v1 (protoc-gen-go, protoc-gen-go-grpc via Buf)
//   - gen/portal     REST client of the patient-portal emergency endpoints (oapi-codegen)
//   - gen/aicopilot  REST client of ai-copilot POST /v1/briefings (oapi-codegen)
//   - gen/dashboard  typed GraphQL client of publishInterventionSheet (genqlient)
//
// Regenerate everything with `go generate ./gen/...` (needs Node.js for `npx @bufbuild/buf`).
package gen

//go:generate npx --yes @bufbuild/buf@1.75.0 generate ../../../contracts/proto --template ../buf.gen.yaml --output .. --path ../../../contracts/proto/nabd/coverage/v1
//go:generate go tool oapi-codegen -config portal/oapi-codegen.yaml ../../../contracts/openapi/patient-portal.v1.yaml
//go:generate go tool oapi-codegen -config aicopilot/oapi-codegen.yaml ../../../contracts/openapi/ai-copilot.v1.yaml
//go:generate go tool genqlient dashboard/genqlient.yaml

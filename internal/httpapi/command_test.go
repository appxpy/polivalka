package httpapi

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/appxpy/polivalka/internal/api"
)

func TestCommandWireFormat(t *testing.T) {
	variants := map[string]string{
		"stop": "", "resume": "", "measureStop": "", "valveTest": "", "plantRemove": "", "tuneBegin": "", "tuneSave": "", "tuneCancel": "",
		"timed": `,"value":300`, "water": `,"value":500`, "tank": `,"value":0`, "measure": `,"value":5000`, "calibrate": `,"value":1`,
		"timezone": `,"value":-720`, "ruleDelete": `,"value":16`,
		"tunePreview": `,"payload":{"closed":false,"delta":-100}`,
		"valve":       `,"payload":{"openUs":1000,"closedUs":2000}`,
		"rename":      `,"payload":{"name":"Фикус"}`, "plantAdd": `,"payload":{"name":"A"}`,
		"ruleSet": `,"payload":{"id":0,"minute":1439,"days":127,"ml":500,"enabled":true}`,
	}
	for kind, fields := range variants {
		t.Run(kind, func(t *testing.T) {
			in := fmt.Sprintf(`{"id":"x","channel":4,"type":"%s"%s}`, kind, fields)
			var cmd api.Command
			if err := json.Unmarshal([]byte(in), &cmd); err != nil {
				t.Fatal(err)
			}
			if err := cmd.Validate(); err != nil {
				t.Fatal(err)
			}
			out, err := cmd.MarshalJSON()
			if err != nil || string(out) != in {
				t.Fatalf("changed wire format %s (%v)", out, err)
			}
		})
	}
}

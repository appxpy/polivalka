package watering

import (
	"strings"
	"testing"
)

func TestInterlocks(t *testing.T) {
	zero := 0
	tests := []struct {
		name   string
		cmd    Command
		change func(*Snapshot, *Command)
		want   string
	}{
		{"five minute boundary", Command{Type: "water", Value: 500}, nil, ""},
		{"over five minutes", Command{Type: "water", Value: 500}, func(s *Snapshot, c *Command) { s.Device.MsPerMl++ }, "Полив превысит 300 секунд"},
		{"empty reservoir", Command{Type: "timed", Value: 2}, func(s *Snapshot, c *Command) { s.Device.Empty = true }, "Проверь воду в баке"},
		{"pause", Command{Type: "measure", Value: 300}, func(s *Snapshot, c *Command) { s.Device.Paused = true }, "Сними паузу"},
		{"queued", Command{Type: "water", Value: 1}, func(s *Snapshot, c *Command) { s.Device.Queued = 8 }, "Очередь заполнена"},
		{"stop during fault", Command{Type: "stop"}, func(s *Snapshot, c *Command) { s.Device.Phase = "fault"; s.Channels = nil }, ""},
		{"missing channel", Command{Type: "timed", Channel: 2, Value: 1}, nil, "Растение не найдено"},
		{"disabled channel", Command{Type: "timed", Value: 1}, func(s *Snapshot, c *Command) { s.Channels[0].Available = false }, "На этом канале отключён клапан"},
		{"tune past endpoint", Command{Type: "tunePreview"}, func(s *Snapshot, c *Command) {
			s.Device = Device{Phase: "tuning", ActiveChannel: &zero, Draft: &Draft{OpenUs: 1000, ClosedUs: 2000}}
			c.Payload.Closed = true
			c.Payload.Delta = 1
		}, "Импульс вне диапазона 1000–2000 мкс"},
		{"tune save same points", Command{Type: "tuneSave"}, func(s *Snapshot, c *Command) {
			s.Device = Device{Phase: "tuning", ActiveChannel: &zero, Draft: &Draft{OpenUs: 1500, ClosedUs: 1500}}
		}, "Положения должны отличаться"},
		{"remove scheduled", Command{Type: "plantRemove"}, nil, "Сначала удали расписания растения"},
		{"new calibration too slow", Command{Type: "calibrate", Value: 10}, func(s *Snapshot, c *Command) { s.Device.MeasuredMs = 6010 }, "Проверь длительность поливов в расписании"},
		{"unknown schedule", Command{Type: "ruleDelete", Value: 2}, nil, "Правило не найдено"},
		{"require calibration", Command{Type: "ruleSet"}, func(s *Snapshot, c *Command) { s.Device.MsPerMl = 0; c.Payload.ML = 10 }, "Сначала измерь расход"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := Snapshot{Device: Device{Phase: "idle", MsPerMl: 600}, Channels: []Channel{{Available: true}}, Rules: []Rule{{ID: 1, ML: 500}}}
			if tt.change != nil {
				tt.change(&s, &tt.cmd)
			}
			if got := s.Refusal(tt.cmd); got != tt.want {
				t.Fatalf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func TestPlantNames(t *testing.T) {
	for _, name := range []string{"", "  ", "a\nb", strings.Repeat("я", 24)} {
		if ValidName(name) {
			t.Errorf("accepted invalid name %q", name)
		}
	}
	if !ValidName(strings.Repeat("я", 23) + "X") {
		t.Fatal("47-byte UTF-8 name rejected")
	}
}

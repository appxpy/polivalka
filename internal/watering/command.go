// Package watering owns interlocks and controller timing. The device rechecks
// its live inputs before running a command accepted against a snapshot.
package watering

import (
	"slices"
	"strings"
	"unicode/utf8"
)

// Command and Snapshot project only fields used by the interlocks. The wire
// adapter validates bounds and retains the full payload for the ESP32.
type Command struct {
	ID, Type       string
	Channel, Value int
	Payload        struct {
		Name                            string
		OpenUs, ClosedUs, Delta, ID, ML int
		Closed                          bool
	}
}

type Channel struct {
	ID        int
	Available bool
}
type Rule struct{ ID, Channel, ML int }
type Draft struct{ OpenUs, ClosedUs int }
type Device struct {
	OtaTarget                   string
	Phase, Mode                 string
	ActiveChannel               *int
	Draft                       *Draft
	Pump, Paused, Empty         bool
	Queued, MsPerMl, MeasuredMs int
}
type Snapshot struct {
	Device   Device
	Channels []Channel
	Rules    []Rule
}

func ValidName(s string) bool {
	return len(s) <= 47 && utf8.ValidString(s) && strings.TrimSpace(s) != "" && !strings.ContainsFunc(s, func(c rune) bool { return c < 32 || c == 127 })
}

func (c Command) ValidPayload() bool {
	switch c.Type {
	case "rename", "plantAdd":
		return ValidName(c.Payload.Name)
	case "valve":
		return c.Payload.OpenUs != c.Payload.ClosedUs
	}
	return true
}

func (d Device) dose(ml int) string {
	if d.MsPerMl == 0 {
		return "Сначала измерь расход"
	}
	if ml*d.MsPerMl > 300000 {
		return "Полив превысит 300 секунд"
	}
	return ""
}

func (d Device) tune(c Command) string {
	if d.Phase != "tuning" || d.ActiveChannel == nil || *d.ActiveChannel != c.Channel {
		return "Настройка этого клапана не активна"
	}
	if c.Type == "tuneCancel" {
		return ""
	}
	if d.Draft == nil || d.Pump {
		return "Нет данных для настройки клапана"
	}
	if c.Type == "tuneSave" {
		if d.Draft.OpenUs == d.Draft.ClosedUs {
			return "Положения должны отличаться"
		}
		return ""
	}
	point := d.Draft.OpenUs
	if c.Payload.Closed {
		point = d.Draft.ClosedUs
	}
	if next := point + c.Payload.Delta; next < 1000 || next > 2000 {
		return "Импульс вне диапазона 1000–2000 мкс"
	}
	return ""
}

// Refusal returns the reason a structurally valid command cannot run now.
func (s Snapshot) Refusal(c Command) string {
	d := s.Device
	if d.OtaTarget != "" && c.Type != "stop" {
		return "Идёт обновление прошивки"
	}
	idle := ""
	if d.Phase != "idle" || d.Pump || d.Queued > 0 {
		idle = "Дождись освобождения контроллера"
	}
	i := slices.IndexFunc(s.Channels, func(ch Channel) bool { return ch.ID == c.Channel })
	switch c.Type {
	case "stop", "tank", "resume":
		return ""
	case "timezone":
		return idle
	case "plantAdd":
		if i >= 0 {
			return "Канал уже занят"
		}
		return idle
	}
	if i < 0 {
		return "Растение не найдено"
	}
	hasRule := func(id int) bool {
		return slices.ContainsFunc(s.Rules, func(r Rule) bool { return r.Channel == c.Channel && r.ID == id })
	}
	switch c.Type {
	case "valve", "rename":
		return idle
	case "plantRemove":
		if slices.ContainsFunc(s.Rules, func(r Rule) bool { return r.Channel == c.Channel }) {
			return "Сначала удали расписания растения"
		}
		return idle
	case "ruleDelete":
		if !hasRule(c.Value) {
			return "Правило не найдено"
		}
		return idle
	}
	if !s.Channels[i].Available {
		return "На этом канале отключён клапан"
	}
	switch c.Type {
	case "tuneSave", "tuneCancel", "tunePreview":
		return d.tune(c)
	case "tuneBegin":
		return idle
	case "ruleSet":
		if c.Payload.ID == 0 && len(s.Rules) >= 16 {
			return "Все 16 правил заняты"
		}
		if c.Payload.ID != 0 && !hasRule(c.Payload.ID) {
			return "Правило не найдено"
		}
		if idle != "" {
			return idle
		}
		return d.dose(c.Payload.ML)
	case "measureStop":
		if d.Mode == "measure" && d.ActiveChannel != nil && *d.ActiveChannel == c.Channel && d.Pump && d.Phase == "pumping" {
			return ""
		}
		return "Нет активного замера"
	case "calibrate":
		if idle != "" {
			return idle
		}
		if d.MeasuredMs == 0 {
			return "Нет завершённого замера"
		}
		ratio := (d.MeasuredMs + c.Value/2) / c.Value
		if ratio == 0 {
			return "Проверь объём и длительность замера"
		}
		if slices.ContainsFunc(s.Rules, func(r Rule) bool { return r.ML*ratio > 300000 }) {
			return "Проверь длительность поливов в расписании"
		}
		return ""
	case "timed", "water", "measure", "valveTest":
		if d.Paused {
			return "Сними паузу"
		}
		if d.Empty {
			return "Проверь воду в баке"
		}
		if d.Phase == "fault" {
			return "Ошибка контроллера"
		}
		if c.Type != "water" {
			return idle
		}
		if d.Phase == "tuning" || d.Mode != "" && d.Mode != "volume" {
			return "Контроллер занят"
		}
		if d.Queued >= 8 {
			return "Очередь заполнена"
		}
		return d.dose(c.Value)
	}
	return "Неизвестная команда"
}

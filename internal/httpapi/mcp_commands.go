package httpapi

import (
	"context"
	"errors"
	"strings"

	"github.com/appxpy/polivalka/internal/api"
	"github.com/google/uuid"
)

func validLetter(channel string) bool {
	return len(channel) == 1 && strings.Contains("ABCDE", channel)
}

type waterArgs struct {
	CommandID string `json:"commandId" jsonschema:"Уникальный UUID этой команды. Сохранять при потере ответа"`
	Channel   string `json:"channel" jsonschema:"Латинская буква A B C D или E из get_status"`
	ML        int    `json:"ml" jsonschema:"Запрошенный объём в миллилитрах от 1 до 500"`
}
type pauseArgs struct {
	CommandID string `json:"commandId" jsonschema:"Уникальный UUID этой команды"`
}

func (h handler) mcpWater(ctx context.Context, in waterArgs) (mcpOutput, error) {
	if !validLetter(in.Channel) {
		return nil, errors.New("Укажи латинскую букву канала A–E")
	}
	return h.mcpSubmit(ctx, in.CommandID, api.NewWaterCommandCommand(api.WaterCommand{
		ID: api.ID(in.CommandID), Type: api.WaterCommandTypeWater, Channel: api.ChannelId(in.Channel[0] - 'A'), Value: api.Dose(in.ML),
	}))
}

// Stop and resume are global. The controller wire format still requires a channel.
func (h handler) mcpPause(action api.StopCommandType) toolFunc[pauseArgs] {
	return func(ctx context.Context, in pauseArgs) (mcpOutput, error) {
		return h.mcpSubmit(ctx, in.CommandID, api.NewStopCommandCommand(api.StopCommand{
			ID: api.ID(in.CommandID), Type: action, Channel: 0,
		}))
	}
}

func (h handler) mcpSubmit(ctx context.Context, id string, cmd api.Command) (mcpOutput, error) {
	parsed, err := uuid.Parse(id)
	if err != nil || parsed == uuid.Nil || parsed.String() != id {
		return nil, errors.New("Нужен уникальный commandId в формате UUID в нижнем регистре")
	}
	if cmd.Validate() != nil {
		return nil, errors.New("Проверь параметры команды и объём 1–500 мл")
	}
	// Use the panel mailbox and all live interlocks. A lost acknowledgement
	// must never cause a new delivery with a fresh ID.
	res, err := h.SubmitCommand(ctx, cmd)
	if err != nil {
		return nil, errors.New("Статус команды неизвестен. Не повторяй запуск, проверь get_status и get_events")
	}
	switch v := res.(type) {
	case *api.SubmitCommandAccepted:
		return mcpOutput{"commandId": id, "status": "accepted", "message": "Сервер принял команду. Проверь result.id и result.ok через get_status. Физическое выполнение не подтверждено."}, nil
	case *api.SubmitCommandConflict:
		return nil, errors.New(v.Response.Error)
	case *api.SubmitCommandBadRequest:
		return nil, errors.New(v.Response.Error)
	default:
		return nil, errors.New("Нет подтверждения. Проверь get_status")
	}
}

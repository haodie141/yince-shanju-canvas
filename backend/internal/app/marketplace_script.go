package app

import (
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"yingce/backend/internal/model"
)

const (
	marketScriptMaxChapters   = 5000
	marketScriptMaxBlocks     = 8000
	marketScriptMaxShots      = 8000
	marketScriptMaxCharacters = 3000
	marketScriptMaxWorldItems = 5000
)

// MarketScriptPreviewView 是卖家当前草稿的买家视角投影，不落库、不触发交易。
type MarketScriptPreviewView struct {
	Bundle  MarketScriptBundle        `json:"bundle"`
	Summary MarketScriptPublicSummary `json:"summary"`
}

func (s *Service) normalizeMarketScriptImport(user *model.User, input *MarketScriptImportInput, submit bool) (*MarketScriptImportInput, error) {
	if input == nil {
		return nil, nil
	}
	input.SourceName = strings.TrimSpace(input.SourceName)
	input.SourceHash = strings.TrimSpace(input.SourceHash)
	if input.SourceHash == "" {
		return nil, BadAuthRequest("TXT 文件指纹缺失，请重新上传")
	}
	if utf8.RuneCountInString(input.SourceName) > 255 {
		return nil, BadAuthRequest("TXT 文件名过长")
	}
	bundle := &input.Bundle
	bundle.SourceName = input.SourceName
	bundle.SourceHash = input.SourceHash
	if bundle.ImportedAt == "" {
		bundle.ImportedAt = time.Now().UTC().Format(time.RFC3339)
	}
	if bundle.Chapters == nil {
		bundle.Chapters = []MarketScriptChapter{}
	}
	if bundle.OutlineEpisodes == nil {
		bundle.OutlineEpisodes = []MarketScriptOutlineEpisode{}
	}
	if bundle.OutlineNodes == nil {
		bundle.OutlineNodes = []MarketScriptOutlineNode{}
	}
	if bundle.Characters == nil {
		bundle.Characters = []MarketScriptCharacter{}
	}
	if bundle.WorldItems == nil {
		bundle.WorldItems = []MarketScriptWorldItem{}
	}
	if bundle.UnrecognizedLines == nil {
		bundle.UnrecognizedLines = []MarketScriptUnrecognizedLine{}
	}
	if bundle.Warnings == nil {
		bundle.Warnings = []string{}
	}
	if len(bundle.Chapters) > marketScriptMaxChapters {
		return nil, BadAuthRequest("正文章节数量超出限制")
	}
	ids := make(map[string]string)
	chapterByID := make(map[string]*MarketScriptChapter)
	for index := range bundle.Chapters {
		chapter := &bundle.Chapters[index]
		chapter.ID = strings.TrimSpace(chapter.ID)
		chapter.Title = strings.TrimSpace(chapter.Title)
		if chapter.ID == "" || chapter.Title == "" {
			return nil, BadAuthRequest("正文章节缺少标识或标题")
		}
		if _, exists := ids[chapter.ID]; exists {
			return nil, BadAuthRequest("正文章节标识重复")
		}
		ids[chapter.ID] = "chapter"
		if chapter.Number < 0 {
			return nil, BadAuthRequest("正文章节集号不能为负数")
		}
		if utf8.RuneCountInString(chapter.Title) > 200 {
			return nil, BadAuthRequest("正文章节标题过长")
		}
		if len(chapter.Blocks) == 0 {
			text := strings.TrimSpace(chapter.Text)
			if text != "" {
				chapter.Blocks = []MarketScriptBlock{{ID: "block-" + chapter.ID + "-0", Text: text}}
			}
		}
		if len(chapter.Blocks) > marketScriptMaxBlocks {
			return nil, BadAuthRequest("正文章节段落数量超出限制")
		}
		var textParts []string
		for blockIndex := range chapter.Blocks {
			block := &chapter.Blocks[blockIndex]
			block.ID = strings.TrimSpace(block.ID)
			if block.ID == "" {
				return nil, BadAuthRequest("正文段落缺少标识")
			}
			if _, exists := ids[block.ID]; exists {
				return nil, BadAuthRequest("正文段落标识重复")
			}
			ids[block.ID] = "block"
			if strings.TrimSpace(block.Text) == "" {
				continue
			}
			textParts = append(textParts, block.Text)
		}
		if len(textParts) > 0 {
			chapter.Text = strings.Join(textParts, "\n\n")
		}
		chapter.WordCount = utf8.RuneCountInString(strings.ReplaceAll(strings.ReplaceAll(chapter.Text, " ", ""), "\n", ""))
		if strings.TrimSpace(chapter.Text) == "" && submit {
			return nil, BadAuthRequest(fmt.Sprintf("第 %d 集正文为空，无法提交审核", chapter.Number))
		}
		if len(chapter.Shots) > marketScriptMaxShots {
			return nil, BadAuthRequest("分镜数量超出限制")
		}
		for shotIndex := range chapter.Shots {
			shot := &chapter.Shots[shotIndex]
			shot.ID = strings.TrimSpace(shot.ID)
			if shot.ID == "" {
				return nil, BadAuthRequest("分镜缺少标识")
			}
			if _, exists := ids[shot.ID]; exists {
				return nil, BadAuthRequest("分镜标识重复")
			}
			ids[shot.ID] = "shot"
		}
		chapterByID[chapter.ID] = chapter
	}
	if submit && len(bundle.Chapters) == 0 {
		return nil, BadAuthRequest("提交审核前请上传或填写剧本正文")
	}
	for index := range bundle.OutlineEpisodes {
		item := &bundle.OutlineEpisodes[index]
		item.ID = strings.TrimSpace(item.ID)
		item.Title = strings.TrimSpace(item.Title)
		if item.ID == "" || item.Title == "" {
			return nil, BadAuthRequest("大纲条目缺少标识或标题")
		}
		if _, exists := ids[item.ID]; exists {
			return nil, BadAuthRequest("大纲条目标识重复")
		}
		ids[item.ID] = "outline"
	}
	for index := range bundle.OutlineNodes {
		item := &bundle.OutlineNodes[index]
		item.ID = strings.TrimSpace(item.ID)
		item.Title = strings.TrimSpace(item.Title)
		if item.ID == "" || item.Title == "" {
			return nil, BadAuthRequest("剧情节点缺少标识或标题")
		}
		if _, exists := ids[item.ID]; exists {
			return nil, BadAuthRequest("剧情节点标识重复")
		}
		ids[item.ID] = "node"
	}
	if len(bundle.Characters) > marketScriptMaxCharacters {
		return nil, BadAuthRequest("角色数量超出限制")
	}
	for index := range bundle.Characters {
		item := &bundle.Characters[index]
		item.ID = strings.TrimSpace(item.ID)
		item.Name = strings.TrimSpace(item.Name)
		item.Role = strings.TrimSpace(item.Role)
		item.ImageResourceID = strings.TrimSpace(item.ImageResourceID)
		item.ImageURL = ""
		if item.ID == "" || item.Name == "" {
			return nil, BadAuthRequest("角色缺少标识或姓名")
		}
		if _, exists := ids[item.ID]; exists {
			return nil, BadAuthRequest("角色标识重复")
		}
		ids[item.ID] = "character"
	}
	if len(bundle.WorldItems) > marketScriptMaxWorldItems {
		return nil, BadAuthRequest("世界设定条目数量超出限制")
	}
	for index := range bundle.WorldItems {
		item := &bundle.WorldItems[index]
		item.ID = strings.TrimSpace(item.ID)
		item.Kind = strings.TrimSpace(item.Kind)
		item.Name = strings.TrimSpace(item.Name)
		item.ImageResourceID = strings.TrimSpace(item.ImageResourceID)
		item.ImageURL = ""
		if item.Kind != "worldview" && item.Kind != "scene" && item.Kind != "prop" && item.Kind != "relation" {
			return nil, BadAuthRequest("世界设定类型无效")
		}
		if item.ID == "" || item.Name == "" {
			return nil, BadAuthRequest("世界设定条目缺少标识或名称")
		}
		if _, exists := ids[item.ID]; exists {
			return nil, BadAuthRequest("世界设定条目标识重复")
		}
		ids[item.ID] = "world"
	}
	scope := &input.Scope
	if scope.Chapters == nil {
		scope.Chapters = map[string]MarketScriptChapterSelection{}
	}
	if scope.OutlineEpisodes == nil {
		scope.OutlineEpisodes = []string{}
	}
	if scope.OutlineNodes == nil {
		scope.OutlineNodes = []string{}
	}
	if scope.Characters == nil {
		scope.Characters = []string{}
	}
	if scope.CharacterImages == nil {
		scope.CharacterImages = []string{}
	}
	if scope.WorldItems == nil {
		scope.WorldItems = []string{}
	}
	if scope.WorldImages == nil {
		scope.WorldImages = []string{}
	}
	chaptersByID := chapterByID
	for chapterID, selection := range scope.Chapters {
		chapter, ok := chaptersByID[chapterID]
		if !ok {
			return nil, BadAuthRequest("公开试读引用了不存在的章节，请重新选择")
		}
		if selection.Mode != "full" && selection.Mode != "fragment" {
			return nil, BadAuthRequest("公开试读模式无效")
		}
		if selection.Mode == "full" {
			scope.Chapters[chapterID] = MarketScriptChapterSelection{Mode: "full"}
			continue
		}
		start := blockIndex(chapter, selection.StartBlockID)
		end := blockIndex(chapter, selection.EndBlockID)
		if start < 0 || end < start {
			return nil, BadAuthRequest(fmt.Sprintf("第 %d 集的试读片段边界无效，请重新选择", chapter.Number))
		}
	}
	outlineEpisodeIDs := make(map[string]struct{})
	for index := range bundle.OutlineEpisodes {
		outlineEpisodeIDs[bundle.OutlineEpisodes[index].ID] = struct{}{}
	}
	for _, id := range scope.OutlineEpisodes {
		if _, ok := outlineEpisodeIDs[id]; !ok {
			return nil, BadAuthRequest("公开大纲引用了不存在的集，请重新选择")
		}
	}
	// 只保留本版本仍存在的公开选择，避免旧数据指向已删除条目。
	scope.OutlineEpisodes = uniqueStrings(scope.OutlineEpisodes)
	outlineNodeIDs := make(map[string]struct{})
	for index := range bundle.OutlineNodes {
		outlineNodeIDs[bundle.OutlineNodes[index].ID] = struct{}{}
	}
	for _, id := range scope.OutlineNodes {
		if _, ok := outlineNodeIDs[id]; !ok {
			return nil, BadAuthRequest("公开剧情节点引用了不存在的条目，请重新选择")
		}
	}
	scope.OutlineNodes = uniqueStrings(scope.OutlineNodes)
	characterByID := make(map[string]*MarketScriptCharacter)
	for index := range bundle.Characters {
		characterByID[bundle.Characters[index].ID] = &bundle.Characters[index]
	}
	worldByID := make(map[string]*MarketScriptWorldItem)
	for index := range bundle.WorldItems {
		worldByID[bundle.WorldItems[index].ID] = &bundle.WorldItems[index]
	}
	for _, id := range scope.Characters {
		if _, ok := characterByID[id]; !ok {
			return nil, BadAuthRequest("公开角色引用了不存在的条目，请重新选择")
		}
	}
	for _, id := range scope.WorldItems {
		if _, ok := worldByID[id]; !ok {
			return nil, BadAuthRequest("公开设定引用了不存在的条目，请重新选择")
		}
	}
	scope.Characters = uniqueStrings(scope.Characters)
	scope.WorldItems = uniqueStrings(scope.WorldItems)
	characterImages := make([]string, 0, len(scope.CharacterImages))
	for _, id := range uniqueStrings(scope.CharacterImages) {
		character, ok := characterByID[id]
		if !ok {
			return nil, BadAuthRequest("公开角色图片引用了不存在的角色")
		}
		if _, selected := inStrings(scope.Characters, id); !selected {
			return nil, BadAuthRequest("公开角色图片前请先公开该角色")
		}
		if character.ImageResourceID == "" {
			return nil, BadAuthRequest(fmt.Sprintf("角色「%s」尚未绑定图片", character.Name))
		}
		characterImages = append(characterImages, id)
	}
	scope.CharacterImages = characterImages
	worldImages := make([]string, 0, len(scope.WorldImages))
	for _, id := range uniqueStrings(scope.WorldImages) {
		item, ok := worldByID[id]
		if !ok {
			return nil, BadAuthRequest("公开设定图片引用了不存在的条目")
		}
		if _, selected := inStrings(scope.WorldItems, id); !selected {
			return nil, BadAuthRequest("公开设定图片前请先公开该条目")
		}
		if item.ImageResourceID == "" {
			return nil, BadAuthRequest(fmt.Sprintf("设定「%s」尚未绑定图片", item.Name))
		}
		worldImages = append(worldImages, id)
	}
	// 只保留本版本仍存在的公开选择。
	scope.Characters = uniqueStrings(scope.Characters)
	scope.WorldItems = uniqueStrings(scope.WorldItems)
	imageIDs := collectMarketScriptImageIDs(bundle)
	if len(imageIDs) > 0 {
		resources := make([]MarketReferenceResource, 0, len(imageIDs))
		for _, id := range imageIDs {
			resources = append(resources, MarketReferenceResource{ResourceID: id})
		}
		if err := s.ownedResources(user.ID, resources, true, false); err != nil {
			return nil, err
		}
	}
	return input, nil
}

func blockIndex(chapter *MarketScriptChapter, blockID string) int {
	if blockID == "" {
		return -1
	}
	for index := range chapter.Blocks {
		if chapter.Blocks[index].ID == blockID {
			return index
		}
	}
	return -1
}

func inStrings(items []string, target string) (int, bool) {
	for index, item := range items {
		if item == target {
			return index, true
		}
	}
	return -1, false
}

func collectMarketScriptImageIDs(bundle *MarketScriptBundle) []string {
	seen := map[string]struct{}{}
	result := []string{}
	add := func(id string) {
		id = strings.TrimSpace(id)
		if id == "" {
			return
		}
		if _, ok := seen[id]; ok {
			return
		}
		seen[id] = struct{}{}
		result = append(result, id)
	}
	for index := range bundle.Characters {
		add(bundle.Characters[index].ImageResourceID)
	}
	for index := range bundle.WorldItems {
		add(bundle.WorldItems[index].ImageResourceID)
	}
	return result
}

func marketScriptSummary(bundle *MarketScriptBundle) MarketScriptSummary {
	summary := MarketScriptSummary{
		Chapters:        len(bundle.Chapters),
		OutlineEpisodes: len(bundle.OutlineEpisodes),
		OutlineNodes:    len(bundle.OutlineNodes),
		Characters:      len(bundle.Characters),
		WorldItems:      len(bundle.WorldItems),
	}
	for index := range bundle.Chapters {
		summary.Shots += len(bundle.Chapters[index].Shots)
	}
	for index := range bundle.WorldItems {
		switch bundle.WorldItems[index].Kind {
		case "scene":
			summary.Scenes++
		case "prop":
			summary.Props++
		case "relation":
			summary.Relations++
		}
	}
	for index := range bundle.Chapters {
		if bundle.Chapters[index].NeedsReview {
			summary.NeedsReview++
		}
	}
	for index := range bundle.Characters {
		if bundle.Characters[index].NeedsReview {
			summary.NeedsReview++
		}
	}
	for index := range bundle.OutlineEpisodes {
		if bundle.OutlineEpisodes[index].NeedsReview {
			summary.NeedsReview++
		}
	}
	for index := range bundle.WorldItems {
		if bundle.WorldItems[index].NeedsReview {
			summary.NeedsReview++
		}
	}
	return summary
}

func marketScriptBundleWithURLs(bundle MarketScriptBundle, imageURL func(resourceID string) string) MarketScriptBundle {
	result := bundle
	result.Characters = append([]MarketScriptCharacter(nil), bundle.Characters...)
	result.WorldItems = append([]MarketScriptWorldItem(nil), bundle.WorldItems...)
	for index := range result.Characters {
		if result.Characters[index].ImageResourceID != "" {
			result.Characters[index].ImageURL = imageURL(result.Characters[index].ImageResourceID)
		}
	}
	for index := range result.WorldItems {
		if result.WorldItems[index].ImageResourceID != "" {
			result.WorldItems[index].ImageURL = imageURL(result.WorldItems[index].ImageResourceID)
		}
	}
	return result
}

func marketScriptPublicBundle(bundle MarketScriptBundle, scope MarketScriptScope, imageURL func(resourceID string) string) (MarketScriptBundle, MarketScriptPublicSummary) {
	publicBundle := MarketScriptBundle{
		Planning: MarketScriptPlanning{
			ScriptName: "",
			OneLine:    "",
			Outline:    "",
		},
		Chapters:          []MarketScriptChapter{},
		OutlineEpisodes:   []MarketScriptOutlineEpisode{},
		OutlineNodes:      []MarketScriptOutlineNode{},
		Characters:        []MarketScriptCharacter{},
		WorldItems:        []MarketScriptWorldItem{},
		UnrecognizedLines: []MarketScriptUnrecognizedLine{},
		Warnings:          []string{},
	}
	if scope.PlanningPublic {
		publicBundle.Planning.ScriptName = bundle.Planning.ScriptName
		publicBundle.Planning.OneLine = bundle.Planning.OneLine
	}
	if scope.StoryOutlinePublic {
		publicBundle.Planning.Outline = bundle.Planning.Outline
	}
	summary := MarketScriptPublicSummary{}
	for chapterIndex := range bundle.Chapters {
		chapter := bundle.Chapters[chapterIndex]
		selection, ok := scope.Chapters[chapter.ID]
		if !ok {
			continue
		}
		if selection.Mode == "full" {
			publicBundle.Chapters = append(publicBundle.Chapters, chapter)
			summary.Shots += len(chapter.Shots)
			summary.Chapters++
			continue
		}
		start := blockIndex(&chapter, selection.StartBlockID)
		end := blockIndex(&chapter, selection.EndBlockID)
		if start < 0 || end < start {
			continue
		}
		blocks := append([]MarketScriptBlock(nil), chapter.Blocks[start:end+1]...)
		texts := make([]string, 0, len(blocks))
		for index := range blocks {
			texts = append(texts, blocks[index].Text)
		}
		publicBundle.Chapters = append(publicBundle.Chapters, MarketScriptChapter{
			ID:        chapter.ID,
			Number:    chapter.Number,
			Title:     chapter.Title,
			Text:      strings.Join(texts, "\n\n"),
			Blocks:    blocks,
			Shots:     []MarketScriptShot{},
			WordCount: utf8.RuneCountInString(strings.Join(texts, "\n\n")),
		})
		summary.Chapters++
		summary.Fragments++
	}
	for index := range bundle.OutlineEpisodes {
		item := bundle.OutlineEpisodes[index]
		if _, ok := inStrings(scope.OutlineEpisodes, item.ID); ok {
			publicBundle.OutlineEpisodes = append(publicBundle.OutlineEpisodes, item)
		}
	}
	for index := range bundle.OutlineNodes {
		item := bundle.OutlineNodes[index]
		if _, ok := inStrings(scope.OutlineNodes, item.ID); ok {
			publicBundle.OutlineNodes = append(publicBundle.OutlineNodes, item)
		}
	}
	summary.OutlineEpisodes = len(publicBundle.OutlineEpisodes)
	summary.OutlineNodes = len(publicBundle.OutlineNodes)
	for index := range bundle.Characters {
		item := bundle.Characters[index]
		if _, ok := inStrings(scope.Characters, item.ID); !ok {
			continue
		}
		if _, ok := inStrings(scope.CharacterImages, item.ID); !ok || item.ImageResourceID == "" {
			item.ImageResourceID = ""
			item.ImageURL = ""
		} else {
			item.ImageURL = imageURL(item.ImageResourceID)
		}
		publicBundle.Characters = append(publicBundle.Characters, item)
	}
	summary.Characters = len(publicBundle.Characters)
	for index := range publicBundle.Characters {
		if publicBundle.Characters[index].ImageURL != "" {
			summary.CharacterImages++
		}
	}
	for index := range bundle.WorldItems {
		item := bundle.WorldItems[index]
		if _, ok := inStrings(scope.WorldItems, item.ID); !ok {
			continue
		}
		if _, ok := inStrings(scope.WorldImages, item.ID); !ok || item.ImageResourceID == "" {
			item.ImageResourceID = ""
			item.ImageURL = ""
		} else {
			item.ImageURL = imageURL(item.ImageResourceID)
		}
		publicBundle.WorldItems = append(publicBundle.WorldItems, item)
	}
	summary.WorldItems = len(publicBundle.WorldItems)
	for index := range publicBundle.WorldItems {
		if publicBundle.WorldItems[index].ImageURL != "" {
			summary.WorldImages++
		}
	}
	return publicBundle, summary
}

func marketScriptChapterLabel(chapter MarketScriptChapter) string {
	title := strings.TrimSpace(chapter.Title)
	if title == "" {
		title = "未命名"
	}
	if chapter.Number > 0 && !strings.Contains(title, fmt.Sprintf("第%d集", chapter.Number)) {
		return fmt.Sprintf("第%d集：%s", chapter.Number, title)
	}
	return title
}

func marketScriptLegacyTexts(bundle MarketScriptBundle, scope MarketScriptScope) (scriptContent, sampleText, outlineContent, charactersContent, worldContent string) {
	scriptParts := make([]string, 0, len(bundle.Chapters))
	for index := range bundle.Chapters {
		text := strings.TrimSpace(bundle.Chapters[index].Text)
		if text == "" {
			continue
		}
		scriptParts = append(scriptParts, marketScriptChapterLabel(bundle.Chapters[index])+"\n\n"+text)
	}
	scriptContent = strings.TrimSpace(strings.Join(scriptParts, "\n\n"))
	publicBundle, _ := marketScriptPublicBundle(bundle, scope, func(string) string { return "" })
	if len(publicBundle.Chapters) > 0 {
		preview := strings.TrimSpace(publicBundle.Chapters[0].Text)
		runes := []rune(preview)
		if len(runes) > 1500 {
			preview = string(runes[:1500])
		}
		sampleText = preview
	}
	parts := make([]string, 0, 1+len(bundle.OutlineEpisodes))
	if strings.TrimSpace(bundle.Planning.Outline) != "" {
		parts = append(parts, strings.TrimSpace(bundle.Planning.Outline))
	}
	for index := range bundle.OutlineEpisodes {
		item := bundle.OutlineEpisodes[index]
		parts = append(parts, fmt.Sprintf("第%d集 %s\n%s", item.Number, item.Title, strings.TrimSpace(item.Text)))
	}
	outlineContent = strings.TrimSpace(strings.Join(parts, "\n\n"))
	characterParts := make([]string, 0, len(bundle.Characters))
	for index := range bundle.Characters {
		item := bundle.Characters[index]
		characterParts = append(characterParts, strings.TrimSpace(strings.Join([]string{item.Name, item.Role, item.Description}, "\n")))
	}
	charactersContent = strings.TrimSpace(strings.Join(characterParts, "\n\n"))
	worldParts := make([]string, 0, len(bundle.WorldItems))
	for index := range bundle.WorldItems {
		item := bundle.WorldItems[index]
		worldParts = append(worldParts, strings.TrimSpace(strings.Join([]string{item.Name, item.Description}, "\n")))
	}
	worldContent = strings.TrimSpace(strings.Join(worldParts, "\n\n"))
	return
}

func marketScriptImportFromVersion(version *model.MarketListingVersion) (*MarketScriptBundle, *MarketScriptScope) {
	if version == nil || strings.TrimSpace(version.ScriptBundleJSON) == "" {
		return nil, nil
	}
	bundle := decodeMarketJSON[MarketScriptBundle](version.ScriptBundleJSON)
	if len(bundle.Chapters) == 0 && len(bundle.Characters) == 0 && len(bundle.WorldItems) == 0 && strings.TrimSpace(bundle.SourceHash) == "" {
		return nil, nil
	}
	scope := decodeMarketJSON[MarketScriptScope](version.ScriptScopeJSON)
	return &bundle, &scope
}

func marketScriptImportChapters(bundle *MarketScriptBundle) []DramaChapterInput {
	if bundle == nil {
		return nil
	}
	chapters := make([]DramaChapterInput, 0, len(bundle.Chapters))
	for index := range bundle.Chapters {
		item := bundle.Chapters[index]
		title := strings.TrimSpace(item.Title)
		if item.Number > 0 && !strings.Contains(title, fmt.Sprintf("第%d集", item.Number)) {
			title = fmt.Sprintf("第%d集：%s", item.Number, title)
		}
		text := strings.TrimSpace(item.Text)
		if text == "" {
			parts := make([]string, 0, len(item.Blocks))
			for blockIndex := range item.Blocks {
				parts = append(parts, item.Blocks[blockIndex].Text)
			}
			text = strings.Join(parts, "\n\n")
		}
		if text == "" {
			continue
		}
		chapters = append(chapters, DramaChapterInput{Title: title, Text: text})
	}
	return chapters
}

func (s *Service) marketScriptAssetURL(listingID, versionID, resourceID string) string {
	if versionID == "" || resourceID == "" {
		return ""
	}
	return "/api/marketplace/listings/" + listingID + "/script-assets/" + resourceID + "?versionId=" + versionID
}

// PreviewMarketScript 用与公开详情一致的过滤规则返回卖家当前草稿的买家视角。
func (s *Service) PreviewMarketScript(user *model.User, input MarketScriptImportInput) (*MarketScriptPreviewView, error) {
	if err := s.marketplaceBase(user); err != nil {
		return nil, err
	}
	normalized, err := s.normalizeMarketScriptImport(user, &input, false)
	if err != nil {
		return nil, err
	}
	if normalized == nil {
		return nil, BadAuthRequest("请先上传或填写剧本内容")
	}
	publicBundle, summary := marketScriptPublicBundle(normalized.Bundle, normalized.Scope, func(string) string { return "" })
	return &MarketScriptPreviewView{Bundle: publicBundle, Summary: summary}, nil
}

// PrepareMarketScriptAsset 校验结构化剧本配图：卖家、管理员、已购买该版本买方和公开选中图片可读。
func (s *Service) PrepareMarketScriptAsset(user *model.User, listingID, versionID, resourceID string, options ResourceAccessOptions, rangeHeader string) (*ResourceDelivery, error) {
	if user == nil {
		return nil, Unauthorized("请先登录")
	}
	listing, err := s.repo.MarketListing(listingID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, NotFound("作品不存在")
	}
	if err != nil {
		return nil, err
	}
	version, err := s.marketListingVersionForMedia(*listing, versionID)
	if err != nil {
		return nil, BadAuthRequest("作品版本不可用")
	}
	bundle, scope := marketScriptImportFromVersion(version)
	if bundle == nil || scope == nil {
		return nil, NotFound("配图不存在")
	}
	found := false
	publicSelected := false
	for index := range bundle.Characters {
		if bundle.Characters[index].ImageResourceID != resourceID {
			continue
		}
		found = true
		if _, selected := inStrings(scope.Characters, bundle.Characters[index].ID); selected {
			if _, imageSelected := inStrings(scope.CharacterImages, bundle.Characters[index].ID); imageSelected {
				publicSelected = true
			}
		}
	}
	for index := range bundle.WorldItems {
		if bundle.WorldItems[index].ImageResourceID != resourceID {
			continue
		}
		found = true
		if _, selected := inStrings(scope.WorldItems, bundle.WorldItems[index].ID); selected {
			if _, imageSelected := inStrings(scope.WorldImages, bundle.WorldItems[index].ID); imageSelected {
				publicSelected = true
			}
		}
	}
	if !found {
		return nil, NotFound("配图不存在")
	}
	if listing.SellerID == user.ID || user.Role == model.UserRoleAdmin {
		return s.prepareMarketResource(resourceID, listing.SellerID, options, rangeHeader)
	}
	if license, licenseErr := s.repo.MarketLicenseForListingBuyer(listing.ID, user.ID); licenseErr == nil && license.ListingVersionID == version.ID {
		return s.prepareMarketResource(resourceID, listing.SellerID, options, rangeHeader)
	}
	if listing.Status == model.MarketListingStatusApproved && publicSelected {
		current, currentErr := s.repo.MarketListingCurrentVersion(*listing)
		if currentErr == nil && current.ID == version.ID {
			return s.prepareMarketResource(resourceID, listing.SellerID, options, rangeHeader)
		}
	}
	return nil, Forbidden("配图不可访问")
}

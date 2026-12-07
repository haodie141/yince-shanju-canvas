package handler

import (
	"errors"
	"mime"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"yingce/backend/internal/service"
)

// RegisterMarketplaceRoutes 挂载交易市场。用户端整体受功能开关控制；
// 管理端保留入口，便于关闭功能后仍能审核、处理争议和释放额度。
func RegisterMarketplaceRoutes(r *gin.RouterGroup, svc *service.Service) {
	user := r.Group("")
	user.Use(RequireFeature(svc, service.FeatureMarketplace))
	registerMarketUserRoutes(user, svc)
	registerMarketAdminRoutes(r, svc)
}

func registerMarketUserRoutes(r *gin.RouterGroup, svc *service.Service) {
	r.GET("/marketplace/home", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		home, err := svc.MarketplaceHome(user)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, home)
	})
	r.GET("/marketplace/policy", func(c *gin.Context) {
		if _, err := currentUser(c, svc); err != nil {
			failService(c, err)
			return
		}
		policy, err := svc.MarketPolicy()
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, policy)
	})
	r.GET("/marketplace/listings", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		page, err := parsePositiveQueryInt(c.Query("page"), 1)
		if err != nil {
			fail(c, http.StatusBadRequest, errors.New("页码无效"))
			return
		}
		pageSize, err := parsePositiveQueryInt(c.Query("pageSize"), 20)
		if err != nil || pageSize > 50 {
			fail(c, http.StatusBadRequest, errors.New("每页数量无效"))
			return
		}
		items, total, err := svc.MarketplaceListings(user, service.MarketListingKind(c.Query("kind")), c.Query("q"), c.Query("sort"), page, pageSize)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
	})
	r.GET("/marketplace/my/listings", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		items, err := svc.MarketplaceMyListings(user)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items})
	})
	r.GET("/marketplace/listings/:id", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		item, err := svc.MarketplaceListingDetail(user, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	saveListing := func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<20)
		var req service.MarketListingInput
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("作品内容格式无效"))
			return
		}
		item, err := svc.SaveMarketListing(user, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	}
	r.POST("/marketplace/listings", saveListing)
	r.PUT("/marketplace/listings/:id", saveListing)
	r.POST("/marketplace/script/preview", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<20)
		var req service.MarketScriptImportInput
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("剧本内容格式无效"))
			return
		}
		item, err := svc.PreviewMarketScript(user, req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, item)
	})
	r.GET("/marketplace/requests", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		page, err := parsePositiveQueryInt(c.Query("page"), 1)
		if err != nil {
			fail(c, http.StatusBadRequest, errors.New("页码无效"))
			return
		}
		pageSize, err := parsePositiveQueryInt(c.Query("pageSize"), 20)
		if err != nil || pageSize > 50 {
			fail(c, http.StatusBadRequest, errors.New("每页数量无效"))
			return
		}
		items, total, err := svc.MarketplaceRequests(user, c.Query("mine") == "1", c.Query("q"), page, pageSize)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
	})
	r.GET("/marketplace/requests/:id", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		item, err := svc.MarketRequestDetail(user, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	saveRequest := func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20)
		var req service.MarketRequestInput
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("需求内容格式无效"))
			return
		}
		item, err := svc.SaveMarketRequest(user, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	}
	r.POST("/marketplace/requests", saveRequest)
	r.PUT("/marketplace/requests/:id", saveRequest)
	r.POST("/marketplace/requests/:id/applications", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req service.MarketApplicationInput
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("申请内容格式无效"))
			return
		}
		item, err := svc.ApplyMarketRequest(user, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.GET("/marketplace/requests/:id/applications", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		items, err := svc.MarketRequestApplications(user, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items})
	})
	r.POST("/marketplace/requests/:id/select", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			ApplicationID string `json:"applicationId"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8<<10)
		if err := c.ShouldBindJSON(&req); err != nil || strings.TrimSpace(req.ApplicationID) == "" {
			fail(c, http.StatusBadRequest, errors.New("请选择要成交的申请"))
			return
		}
		item, err := svc.SelectMarketApplication(user, c.Param("id"), req.ApplicationID)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.GET("/marketplace/orders", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		page, err := parsePositiveQueryInt(c.Query("page"), 1)
		if err != nil {
			fail(c, http.StatusBadRequest, errors.New("页码无效"))
			return
		}
		pageSize, err := parsePositiveQueryInt(c.Query("pageSize"), 20)
		if err != nil || pageSize > 50 {
			fail(c, http.StatusBadRequest, errors.New("每页数量无效"))
			return
		}
		items, total, err := svc.MarketOrders(user, c.Query("role"), c.Query("q"), page, pageSize)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
	})
	r.GET("/marketplace/orders/:id", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		item, err := svc.MarketOrderDetail(user, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/marketplace/orders/:id/deliver", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req service.MarketDeliveryInput
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<20)
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("交付内容格式无效"))
			return
		}
		item, err := svc.DeliverMarketOrder(user, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/marketplace/orders/:id/accept", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		item, err := svc.AcceptMarketOrder(user, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/marketplace/orders/:id/revision", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			Note string `json:"note"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		_ = c.ShouldBindJSON(&req)
		item, err := svc.ReviseMarketOrder(user, c.Param("id"), req.Note)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/marketplace/orders/:id/cancel", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			Reason string `json:"reason"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		_ = c.ShouldBindJSON(&req)
		item, err := svc.CancelMarketOrder(user, c.Param("id"), req.Reason)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/marketplace/orders/:id/dispute", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			Reason string `json:"reason"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		_ = c.ShouldBindJSON(&req)
		item, err := svc.DisputeMarketOrder(user, c.Param("id"), req.Reason)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/marketplace/listings/:id/purchase", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		key := c.GetHeader("Idempotency-Key")
		if strings.TrimSpace(key) == "" {
			var req struct {
				IdempotencyKey string `json:"idempotencyKey"`
			}
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8<<10)
			_ = c.ShouldBindJSON(&req)
			key = req.IdempotencyKey
		}
		item, err := svc.PurchaseMarketListing(user, c.Param("id"), key)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.GET("/marketplace/licenses/:id", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		item, err := svc.MarketLicenseDetail(user, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/marketplace/licenses/:id/import", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		item, err := svc.ImportMarketLicense(user, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.GET("/marketplace/licenses/:id/content", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		license, content, err := svc.MarketLicenseContent(user, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		c.Header("Cache-Control", "private, no-store")
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": "剧本-" + license.ID + ".txt"}))
		c.Data(http.StatusOK, "text/plain; charset=utf-8", []byte(content))
	})
	r.GET("/marketplace/inquiries", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		items, err := svc.MarketInquiries(user, c.Query("role"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items})
	})
	r.POST("/marketplace/listings/:id/inquiries", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req service.MarketInquiryInput
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("询价内容格式无效"))
			return
		}
		item, err := svc.CreateMarketInquiry(user, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/marketplace/inquiries/:id/reply", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			Reply string `json:"reply"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		_ = c.ShouldBindJSON(&req)
		item, err := svc.ReplyMarketInquiry(user, c.Param("id"), req.Reply)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/marketplace/inquiries/:id/close", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		if err := svc.CloseMarketInquiry(user, c.Param("id")); err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"closed": true})
	})
	r.GET("/marketplace/listings/:id/cover", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		delivery, err := svc.PrepareMarketListingMedia(user, c.Param("id"), c.Query("versionId"), "cover", resourceAccessOptions(c), c.GetHeader("Range"))
		if err != nil {
			fail(c, http.StatusNotFound, errors.New("封面不可用"))
			return
		}
		c.Header("Content-Security-Policy", "sandbox")
		serveResourceDelivery(c, delivery, "private, max-age=300", "")
	})
	r.GET("/marketplace/listings/:id/preview", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		delivery, err := svc.PrepareMarketListingMedia(user, c.Param("id"), c.Query("versionId"), "preview", resourceAccessOptions(c), c.GetHeader("Range"))
		if err != nil {
			fail(c, http.StatusNotFound, errors.New("样片不可用"))
			return
		}
		c.Header("Content-Security-Policy", "sandbox")
		serveResourceDelivery(c, delivery, "private, max-age=300", "")
	})
	r.GET("/marketplace/listings/:id/script-assets/:resourceId", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		delivery, err := svc.PrepareMarketScriptAsset(user, c.Param("id"), c.Query("versionId"), c.Param("resourceId"), resourceAccessOptions(c), c.GetHeader("Range"))
		if err != nil {
			fail(c, http.StatusNotFound, errors.New("配图不可用"))
			return
		}
		c.Header("Content-Security-Policy", "sandbox")
		serveResourceDelivery(c, delivery, "private, max-age=300", "")
	})
	r.GET("/marketplace/requests/:id/references/:resourceId", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		delivery, err := svc.PrepareMarketRequestReference(user, c.Param("id"), c.Param("resourceId"), resourceAccessOptions(c), c.GetHeader("Range"))
		if err != nil {
			fail(c, http.StatusNotFound, errors.New("参考件不可用"))
			return
		}
		c.Header("Content-Security-Policy", "sandbox")
		serveResourceDelivery(c, delivery, "private, max-age=300", "")
	})
	r.GET("/marketplace/orders/:id/deliveries/:deliveryId/resources/:resourceId", func(c *gin.Context) {
		user, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		delivery, err := svc.PrepareMarketDeliveryResource(user, c.Param("id"), c.Param("deliveryId"), c.Param("resourceId"), resourceAccessOptions(c), c.GetHeader("Range"))
		if err != nil {
			fail(c, http.StatusNotFound, errors.New("交付文件不可用"))
			return
		}
		c.Header("Content-Security-Policy", "sandbox")
		serveResourceDelivery(c, delivery, "private, no-store", "")
	})
}

func registerMarketAdminRoutes(r *gin.RouterGroup, svc *service.Service) {
	r.GET("/admin/marketplace/policy", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		if err := svc.RequireAdmin(actor); err != nil {
			failService(c, err)
			return
		}
		policy, err := svc.MarketPolicy()
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, policy)
	})
	r.PUT("/admin/marketplace/policy", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			Paused bool `json:"paused"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8<<10)
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("开关参数无效"))
			return
		}
		policy, err := svc.AdminUpdateMarketPolicy(actor, req.Paused)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, policy)
	})
	r.GET("/admin/marketplace/listings", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		page, _ := parsePositiveQueryInt(c.Query("page"), 1)
		pageSize, _ := parsePositiveQueryInt(c.Query("pageSize"), 20)
		items, total, err := svc.AdminMarketplaceListings(actor, service.MarketListingKind(c.Query("kind")), service.MarketListingStatus(c.Query("status")), c.Query("q"), page, pageSize)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
	})
	r.GET("/admin/marketplace/listings/:id", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		item, err := svc.AdminMarketplaceListingDetail(actor, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/admin/marketplace/listings/:id/review", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req service.MarketReviewInput
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("审核参数无效"))
			return
		}
		item, err := svc.AdminReviewMarketListing(actor, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/admin/marketplace/listings/:id/offline", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			Reason string `json:"reason"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		_ = c.ShouldBindJSON(&req)
		item, err := svc.AdminOfflineMarketListing(actor, c.Param("id"), req.Reason)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.GET("/admin/marketplace/listings/:id/proofs/:resourceId", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		delivery, err := svc.PrepareMarketRightsProof(actor, c.Param("id"), c.Param("resourceId"), resourceAccessOptions(c), c.GetHeader("Range"))
		if err != nil {
			fail(c, http.StatusNotFound, errors.New("证明材料不可用"))
			return
		}
		c.Header("Content-Security-Policy", "sandbox")
		serveResourceDelivery(c, delivery, "private, no-store", "")
	})
	r.GET("/admin/marketplace/requests", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		page, _ := parsePositiveQueryInt(c.Query("page"), 1)
		pageSize, _ := parsePositiveQueryInt(c.Query("pageSize"), 20)
		items, total, err := svc.AdminMarketplaceRequests(actor, service.MarketRequestStatus(c.Query("status")), c.Query("q"), page, pageSize)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
	})
	r.GET("/admin/marketplace/requests/:id", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		item, err := svc.AdminMarketplaceRequestDetail(actor, c.Param("id"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.POST("/admin/marketplace/requests/:id/review", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req service.MarketReviewInput
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("审核参数无效"))
			return
		}
		item, err := svc.AdminReviewMarketRequest(actor, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.GET("/admin/marketplace/orders", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		page, _ := parsePositiveQueryInt(c.Query("page"), 1)
		pageSize, _ := parsePositiveQueryInt(c.Query("pageSize"), 20)
		items, total, err := svc.AdminMarketplaceOrders(actor, service.MarketOrderKind(c.Query("kind")), service.MarketOrderStatus(c.Query("status")), c.Query("q"), c.Query("disputed") == "1", page, pageSize)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
	})
	r.POST("/admin/marketplace/orders/:id/resolve", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req service.MarketResolveInput
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("争议处理参数无效"))
			return
		}
		item, err := svc.AdminResolveMarketOrder(actor, c.Param("id"), req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"item": item})
	})
	r.GET("/admin/marketplace/featured", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		view, err := svc.AdminMarketplaceFeatured(actor)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, view)
	})
	r.PUT("/admin/marketplace/featured", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req struct {
			Slots []service.MarketFeaturedSlotInput `json:"slots"`
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 256<<10)
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("精选配置格式无效"))
			return
		}
		view, err := svc.AdminSaveMarketplaceFeatured(actor, req.Slots)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, view)
	})
	r.GET("/admin/marketplace/ledger", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		page, _ := parsePositiveQueryInt(c.Query("page"), 1)
		pageSize, _ := parsePositiveQueryInt(c.Query("pageSize"), 50)
		items, total, err := svc.AdminMarketLedger(actor, c.Query("orderNo"), c.Query("userId"), service.MarketOrderStatus(c.Query("status")), page, pageSize)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"items": items, "total": total, "page": page, "pageSize": pageSize})
	})
	r.POST("/admin/marketplace/grants", func(c *gin.Context) {
		actor, err := currentUser(c, svc)
		if err != nil {
			failService(c, err)
			return
		}
		var req service.MarketGrantInput
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, errors.New("发放参数无效"))
			return
		}
		account, granted, err := svc.AdminGrantMarketCredits(actor, req)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"account": account, "granted": granted})
	})
}

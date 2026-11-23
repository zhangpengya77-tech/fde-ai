"""
URL configuration for config project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/5.2/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.contrib import admin
from django.urls import include, path

urlpatterns = [
    path('admin/', admin.site.urls),
    # 2026-11-18：課程諮詢（官網表單 API 與教師後台頁）
    path('', include('inquiries.urls')),
    # 2026-11-24：FDE-GCS 地面站（Web 1.0＋SITL 艦隊＋平板版），受 FDE_GCS_ENABLED 控制
    path('gcs/', include('gcs_portal.urls')),
    path('', include('learning.urls')),
]

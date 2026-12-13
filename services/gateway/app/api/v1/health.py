"""Gateway health endpoint."""

from fastapi import APIRouter, Depends

from app.core.config import Settings, get_settings
from app.domain.models import HealthResponse

router = APIRouter(tags=["Health"])


@router.get("/health", response_model=HealthResponse)
def get_health(settings: Settings = Depends(get_settings)) -> HealthResponse:
    return HealthResponse(
        status="ok",
        service=settings.service_name,
        version=settings.service_version,
        environment=settings.environment,
        database="firestore",
        storage="firebase_storage",
        firebase_project_id=settings.firebase_project_id,
    )

